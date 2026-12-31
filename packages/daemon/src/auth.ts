// Watchtower by marksmanx
import { randomInt } from 'node:crypto'
import { ALL_PERMISSIONS, type Permission } from '@watchtower/protocol'
import type { Db } from './db.ts'
import { hashPassword, randomToken, same, sha256, verifyPassword } from './crypto.ts'
import { AppError, bad, conflict, denied, missing } from './errors.ts'
import type { Actor, Logs } from './logs.ts'

const SESSION_MS = 12 * 3600_000, PIN_MS = 10 * 60_000
export interface Admin { id: number; username: string; isMaster: boolean; license: string | null; discordId: string | null; mustChangePassword: boolean; disabled: boolean; permissions: Set<Permission> }
export const can = (a: Admin, p: Permission) => a.isMaster || a.permissions.has(p)
export const actorOf = (a: Admin, origin: Actor['origin'] = 'web'): Actor => ({ id: a.id, name: a.username, origin })

export class Auth {
  #db: Db; #logs: Logs
  #fails = new Map<string, { n: number; until: number }>()
  #pin: { value: string; expires: number; tries: number } | null = null
  #dummy = hashPassword(randomToken())
  onRevoked: (adminId: number) => void = () => {}
  constructor(db: Db, logs: Logs) { this.#db = db; this.#logs = logs }

  // First run -----------------------------------------------------------------
  needsSetup() { return !this.#db.get('SELECT 1 FROM admins WHERE is_master=1') }
  newPin() { const value = String(randomInt(0, 1e8)).padStart(8, '0'); this.#pin = { value, expires: Date.now() + PIN_MS, tries: 0 }; return value }
  async claim(pin: string, username: string, password: string) {
    if (!this.needsSetup()) throw conflict('The master admin already exists.')
    const p = this.#pin
    if (!p || Date.now() > p.expires || p.tries >= 5) throw new AppError(403, 'pin_expired', 'This PIN has expired. Restart Watchtower to get a new one.')
    p.tries++
    if (!same(pin, p.value)) throw new AppError(403, 'pin_wrong', 'Wrong PIN. It is printed in the Watchtower window.')
    checkLogin(username, password)
    const hash = await hashPassword(password)
    if (!this.needsSetup()) throw conflict('The master admin already exists.')
    const { id } = this.#db.run('INSERT INTO admins(username,password_hash,is_master,created_at) VALUES (?,?,1,?)', username, hash, Date.now())
    this.#pin = null
    this.#logs.audit({ id, name: username, origin: 'web' }, { action: 'admin.claim_master' })
    return this.#session(id)
  }

  // Login ---------------------------------------------------------------------
  async login(username: string, password: string, address: string) {
    const keys = [`u:${username.toLowerCase()}|${address}`, `a:${address}`]
    const wait = Math.max(...keys.map((k) => (this.#fails.get(k)?.until ?? 0) - Date.now()))
    if (wait > 0) throw new AppError(429, 'slow_down', `Too many attempts. Try again in ${Math.ceil(wait / 1000)} seconds.`)
    // Counted before the slow check, so parallel attempts cannot slip through together.
    keys.forEach((k, i) => this.#fail(k, i === 0 ? 5 : 20))
    const row = this.#db.get('SELECT * FROM admins WHERE username=?', username)
    const ok = await verifyPassword(password, row?.password_hash ?? (await this.#dummy))
    if (!row || !ok || row.disabled_at) {
      this.#logs.audit({ id: row?.id ?? null, name: username.slice(0, 32), origin: 'web' }, { action: 'auth.login', outcome: 'denied', after: { address } })
      throw new AppError(401, 'bad_login', 'Wrong username or password.')
    }
    keys.forEach((k) => this.#fails.delete(k))
    this.#logs.audit({ id: row.id, name: row.username, origin: 'web' }, { action: 'auth.login', after: { address } })
    return this.#session(row.id)
  }
  #fail(key: string, free: number) {
    if (this.#fails.size > 10_000) for (const [k, v] of this.#fails) if (v.until < Date.now()) this.#fails.delete(k)
    const f = this.#fails.get(key) ?? { n: 0, until: 0 }
    f.n++
    if (f.n >= free) f.until = Date.now() + Math.min(5000 * 2 ** (f.n - free), 900_000)
    this.#fails.set(key, f)
  }
  #session(adminId: number) {
    const token = randomToken(), csrf = randomToken(), now = Date.now()
    this.#db.run('DELETE FROM sessions WHERE expires_at<?', now)
    this.#db.run('INSERT INTO sessions VALUES (?,?,?,?,?)', sha256(token), adminId, sha256(csrf), now, now + SESSION_MS)
    return { token, csrf, maxAge: SESSION_MS / 1000 }
  }
  resolve(token: string | undefined): { admin: Admin; csrfHash: string } | null {
    if (!token) return null
    const s = this.#db.get('SELECT admin_id, csrf_hash FROM sessions WHERE token_hash=? AND expires_at>?', sha256(token), Date.now())
    const admin = s && this.byId(s.admin_id)
    return admin && !admin.disabled ? { admin, csrfHash: s.csrf_hash } : null
  }
  /** A new CSRF token for the same session (the page was reloaded). */
  renewCsrf(token: string) { const csrf = randomToken(); this.#db.run('UPDATE sessions SET csrf_hash=? WHERE token_hash=?', sha256(csrf), sha256(token)); return csrf }
  logout(token: string) { this.#db.run('DELETE FROM sessions WHERE token_hash=?', sha256(token)) }
  endAllSessions() { this.#db.run('DELETE FROM sessions') }

  // Admins --------------------------------------------------------------------
  #map(r: any): Admin {
    return { id: r.id, username: r.username, isMaster: !!r.is_master, license: r.license, discordId: r.discord_id, mustChangePassword: !!r.must_change_pw, disabled: !!r.disabled_at,
      permissions: new Set(this.#db.all('SELECT permission FROM admin_permissions WHERE admin_id=?', r.id).map((x) => x.permission as Permission)) }
  }
  #find(col: 'id' | 'license' | 'discord_id', v: string | number) { const r = this.#db.get(`SELECT * FROM admins WHERE ${col}=?`, v); return r ? this.#map(r) : null }
  byId(id: number) { return this.#find('id', id) }
  byLicense(license: string) { const a = this.#find('license', license); return a && !a.disabled ? a : null }
  byDiscord(id: string) { const a = this.#find('discord_id', id); return a && !a.disabled ? a : null }
  list() { return this.#db.all('SELECT * FROM admins ORDER BY is_master DESC, username').map((r) => this.#map(r)) }

  async create(by: Admin, input: { username: string; password: string; license?: string | null; discordId?: string | null; permissions: Permission[] }) {
    checkLogin(input.username, input.password); this.#mayGrant(by, input.permissions)
    const hash = await hashPassword(input.password)
    return this.#unique(() => this.#db.tx(() => {
      const { id } = this.#db.run('INSERT INTO admins(username,password_hash,license,discord_id,must_change_pw,created_at) VALUES (?,?,?,?,1,?)', input.username, hash, input.license || null, input.discordId || null, Date.now())
      this.#setPermissions(id, input.permissions)
      this.#logs.audit(actorOf(by), { action: 'admin.create', targetType: 'admin', targetId: id, targetName: input.username, after: { permissions: input.permissions } })
      return this.byId(id)!
    }))
  }
  async update(by: Admin, id: number, patch: { license?: string | null; discordId?: string | null; permissions?: Permission[]; disabled?: boolean; password?: string }) {
    const t = this.byId(id); if (!t) throw missing('Admin')
    const self = by.id === id
    if (t.isMaster && !self) throw denied('Only the master admin can change this account.')
    if (self && !by.isMaster) throw denied('You cannot change your own access.')
    if (t.isMaster && (patch.disabled || patch.permissions)) throw bad('The master admin always has full access.')
    // Someone with more rights than you is out of your reach, or you could take over their account.
    if (!self) this.#mayGrant(by, [...t.permissions])
    if (patch.permissions) this.#mayGrant(by, patch.permissions)
    if (patch.password !== undefined) checkLogin(t.username, patch.password)
    const hash = patch.password === undefined ? null : await hashPassword(patch.password)
    const pub = (a: Admin) => ({ license: a.license, discordId: a.discordId, disabled: a.disabled, permissions: [...a.permissions] })
    this.#unique(() => this.#db.tx(() => {
      if (patch.license !== undefined) this.#db.run('UPDATE admins SET license=? WHERE id=?', patch.license || null, id)
      if (patch.discordId !== undefined) this.#db.run('UPDATE admins SET discord_id=? WHERE id=?', patch.discordId || null, id)
      if (patch.permissions) this.#setPermissions(id, patch.permissions)
      if (patch.disabled !== undefined) this.#db.run('UPDATE admins SET disabled_at=? WHERE id=?', patch.disabled ? Date.now() : null, id)
      if (hash) this.#db.run('UPDATE admins SET password_hash=?, must_change_pw=? WHERE id=?', hash, self ? 0 : 1, id)
      if ((hash && !self) || patch.disabled) this.#db.run('DELETE FROM sessions WHERE admin_id=?', id)
      this.#logs.audit(actorOf(by), { action: 'admin.update', targetType: 'admin', targetId: id, targetName: t.username, before: pub(t), after: { ...pub(this.byId(id)!), ...(hash ? { password: 'changed' } : {}) } })
    }))
    this.onRevoked(id)
    return this.byId(id)!
  }
  remove(by: Admin, id: number) {
    const t = this.byId(id); if (!t) throw missing('Admin')
    if (t.isMaster || t.id === by.id) throw denied('This account cannot be deleted.')
    this.#mayGrant(by, [...t.permissions])
    // The rows this admin wrote keep pointing at them, so the account is emptied rather than erased.
    this.#db.tx(() => {
      this.#db.run('DELETE FROM sessions WHERE admin_id=?', id); this.#db.run('DELETE FROM admin_permissions WHERE admin_id=?', id)
      const used = ['bans.created_by', 'bans.revoked_by', 'warns.created_by', 'warns.revoked_by', 'player_notes.author_id', 'whitelist.added_by', 'whitelist_requests.decided_by', 'ban_evidence.added_by', 'backups.created_by']
        .some((c) => { const [table, col] = c.split('.'); return this.#db.get(`SELECT 1 FROM ${table} WHERE ${col}=? LIMIT 1`, id) })
      if (used) this.#db.run("UPDATE admins SET username=?, password_hash='', license=NULL, discord_id=NULL, disabled_at=? WHERE id=?", `${t.username} (removed ${id})`, Date.now(), id)
      else this.#db.run('DELETE FROM admins WHERE id=?', id)
      this.#logs.audit(actorOf(by), { action: 'admin.delete', targetType: 'admin', targetId: id, targetName: t.username })
    })
    this.onRevoked(id)
  }
  async changePassword(a: Admin, current: string, next: string, keepToken: string) {
    const r = this.#db.get('SELECT password_hash FROM admins WHERE id=?', a.id)!
    if (!(await verifyPassword(current, r.password_hash))) throw bad('Your current password is not correct.')
    checkLogin(a.username, next)
    this.#db.run('UPDATE admins SET password_hash=?, must_change_pw=0 WHERE id=?', await hashPassword(next), a.id)
    this.#db.run('DELETE FROM sessions WHERE admin_id=? AND token_hash<>?', a.id, sha256(keepToken))
    this.#logs.audit(actorOf(a), { action: 'admin.password' })
  }
  #mayGrant(by: Admin, list: Permission[]) {
    for (const p of list) { if (!ALL_PERMISSIONS.includes(p)) throw bad(`Unknown permission: ${p}`); if (!can(by, p)) throw denied(`You do not have "${p}" yourself.`) }
  }
  #setPermissions(id: number, list: Permission[]) {
    this.#db.run('DELETE FROM admin_permissions WHERE admin_id=?', id)
    for (const p of new Set(list)) this.#db.run('INSERT INTO admin_permissions VALUES (?,?)', id, p)
  }
  #unique<T>(fn: () => T): T {
    try { return fn() } catch (e) { if (String(e).includes('UNIQUE')) throw conflict('This username, license or Discord account is already used by another admin.'); throw e }
  }
}
function checkLogin(username: string, password: string) {
  if (!/^[\w.-]{3,24}$/.test(username)) throw bad('Username: 3 to 24 letters, numbers, dots, dashes or underscores.')
  if (password.length < 10) throw bad('Password: at least 10 characters.')
  if (password.length > 200) throw bad('Password: 200 characters at most.')
}
