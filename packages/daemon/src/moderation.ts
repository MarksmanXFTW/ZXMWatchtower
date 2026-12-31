// Watchtower by marksmanx
import { formatDuration } from '@watchtower/protocol'
import type { Db, Row } from './db.ts'
import { bad, conflict, denied, missing } from './errors.ts'
import { like, SYSTEM, type Actor, type Logs } from './logs.ts'
import type { SettingsStore } from './settings.ts'
import { randomInt } from 'node:crypto'

export interface Identifier { type: string; value: string }
/** net: is shared by a household, and changes every day and at every start of the server, so it never identifies anyone. */
/** How long a net: code is compared with those of banned players, and kept. */
const NET_LIFE = 86400_000
const isStable = (type: string) => type !== 'net'
const ACTIVE = 'b.revoked_at IS NULL AND (b.expires_at IS NULL OR b.expires_at > ?)'

export function parseIdentifiers(list: unknown): Identifier[] {
  const out = new Map<string, Identifier>()
  for (const s of Array.isArray(list) ? list : []) {
    const m = typeof s === 'string' && s.length <= 200 ? /^([a-z0-9]{2,20}):(\S+)$/i.exec(s) : null
    if (m) out.set(s, { type: m[1]!.toLowerCase(), value: m[2]! })
  }
  return [...out.values()].slice(0, 20)
}

export interface BanInput { playerId?: number; identifiers?: string[]; reason: string; durationSeconds: number | null; note?: string; evidence?: { url?: string; note?: string }[] }

export class Moderation {
  #db: Db; #logs: Logs; #settings: SettingsStore
  onBan: (ban: Row) => void = () => {}
  onUnban: (ban: Row) => void = () => {}
  constructor(db: Db, logs: Logs, settings: SettingsStore) { this.#db = db; this.#logs = logs; this.#settings = settings }

  // Players -------------------------------------------------------------------
  /** Finds or creates the player behind these identifiers, and remembers any new one. */
  identify(name: string, ids: Identifier[], now = Date.now()): number {
    const stable = ids.filter((i) => isStable(i.type))
    if (!stable.length) throw bad('This player has no lasting identifier.')
    return this.#db.tx(() => {
      let id: number | undefined
      for (const i of [...stable].sort((a, b) => Number(b.type === 'license') - Number(a.type === 'license'))) {
        id = this.#db.get('SELECT player_id FROM player_identifiers WHERE type=? AND value=? AND bannable=1', i.type, i.value)?.player_id
        if (id) break
      }
      const clean = name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 64) || 'Unknown'
      if (id) this.#db.run('UPDATE players SET name=?, last_seen_at=? WHERE id=?', clean, now, id)
      else id = this.#db.run('INSERT INTO players(name,first_seen_at,last_seen_at) VALUES (?,?,?)', clean, now, now).id
      for (const i of ids) {
        const seen = this.#db.run('UPDATE player_identifiers SET last_seen_at=? WHERE player_id=? AND type=? AND value=?', now, id, i.type, i.value)
        if (!seen.changes) this.#db.run('INSERT OR IGNORE INTO player_identifiers(player_id,type,value,bannable,first_seen_at,last_seen_at) VALUES (?,?,?,?,?,?)', id, i.type, i.value, isStable(i.type) ? 1 : 0, now, now)
      }
      return id
    })
  }
  player(id: number): Row {
    const p = this.#db.get('SELECT * FROM players WHERE id=?', id)
    if (!p) throw missing('Player')
    return p.merged_into_id ? this.player(p.merged_into_id) : p
  }
  identifiers(playerId: number) { return this.#db.all('SELECT type, value, bannable, first_seen_at, last_seen_at FROM player_identifiers WHERE player_id=? ORDER BY bannable DESC, type, last_seen_at DESC', playerId) }

  /** `filter` takes several names with commas: all of them must hold. */
  searchPlayers(q: { text?: string; filter?: string; sort?: string; dir?: string; page?: number }, online: Map<number, number>) {
    const now = Date.now(), where = ['p.merged_into_id IS NULL'], p: (string | number)[] = []
    const text = q.text?.trim()
    if (text) {
      const serverId = /^#?\d{1,6}$/.test(text) ? online.get(Number(text.replace('#', ''))) : undefined
      const value = text.replace(/^[a-z0-9]{2,20}:/i, '')
      where.push(`(p.name LIKE ? ESCAPE '\\' OR p.id=? OR EXISTS(SELECT 1 FROM player_identifiers i WHERE i.player_id=p.id AND i.value LIKE ? ESCAPE '\\') OR EXISTS(SELECT 1 FROM bans b WHERE b.player_id=p.id AND b.public_id LIKE ? ESCAPE '\\'))`)
      p.push(like(text), serverId ?? -1, like(value), like(text))
    }
    const on = [...new Set(online.values())], want = new Set(q.filter?.split(','))
    if (want.has('online')) where.push(`p.id IN (${on.join(',') || 'NULL'})`)
    if (want.has('banned')) { where.push(`EXISTS(SELECT 1 FROM bans b WHERE b.player_id=p.id AND ${ACTIVE})`); p.push(now) }
    if (want.has('new')) { where.push('p.first_seen_at>?'); p.push(now - 7 * 86400_000) }
    if (want.has('warned')) where.push('EXISTS(SELECT 1 FROM warns w WHERE w.player_id=p.id AND w.revoked_at IS NULL)')
    if (want.has('whitelisted')) { where.push('EXISTS(SELECT 1 FROM whitelist w JOIN player_identifiers i ON i.type=w.type AND i.value=w.value WHERE i.player_id=p.id AND (w.expires_at IS NULL OR w.expires_at>?))'); p.push(now) }
    const [col, usual] = ({ playtime: ['p.playtime_seconds', 'DESC'], name: ['p.name COLLATE NOCASE', 'ASC'], first: ['p.first_seen_at', 'DESC'], warns: ['warns', 'DESC'] } as Record<string, [string, string]>)[q.sort ?? ''] ?? ['p.last_seen_at', 'DESC'], order = `${col} ${q.dir === 'asc' ? 'ASC' : q.dir === 'desc' ? 'DESC' : usual}`
    const w = where.join(' AND '), size = 50
    const total = this.#db.get(`SELECT count(*) n FROM players p WHERE ${w}`, ...p)!.n as number
    const rows = this.#db.all(`SELECT p.*, (SELECT b.public_id FROM bans b WHERE b.player_id=p.id AND ${ACTIVE} LIMIT 1) AS ban, (SELECT count(*) FROM warns w WHERE w.player_id=p.id AND w.revoked_at IS NULL) AS warns
      FROM players p WHERE ${w} ORDER BY ${on.length && (!q.sort || q.sort === 'seen') && q.dir !== 'asc' ? `p.id IN (${on.join(',')}) DESC,` : ''} ${order}, p.id LIMIT ${size} OFFSET ${size * Math.max(0, (q.page ?? 1) - 1)}`, now, ...p)
    return { total, pageSize: size, rows }
  }

  /** The lasting identifiers, and only the newest net: code. */
  #shown(id: number) { const all = this.identifiers(id), last = all.find((i) => i.type === 'net'); return all.filter((i) => i.type !== 'net' || i === last) }
  /** Forgets the net: codes that nothing compares any more. Lasting identifiers are never touched. */
  pruneNet(now = Date.now()) { return this.#db.run("DELETE FROM player_identifiers WHERE type='net' AND bannable=0 AND last_seen_at<=?", now - NET_LIFE).changes }
  dossier(id: number) {
    const p = this.player(id), pid = p.id as number
    return {
      player: p, identifiers: this.#shown(pid),
      bans: this.#db.all(`${BAN_SELECT} WHERE b.player_id=? ORDER BY b.id DESC`, pid).map((b) => this.#ban(b)),
      warns: this.#db.all('SELECT w.*, a.username AS author, r.username AS revoker FROM warns w LEFT JOIN admins a ON a.id=w.created_by LEFT JOIN admins r ON r.id=w.revoked_by WHERE w.player_id=? ORDER BY w.id DESC', pid),
      notes: this.#db.all('SELECT n.*, a.username AS author FROM player_notes n JOIN admins a ON a.id=n.author_id WHERE n.player_id=? AND n.deleted_at IS NULL ORDER BY n.pinned DESC, n.id DESC', pid),
      sessions: this.#db.all('SELECT * FROM player_sessions WHERE player_id=? ORDER BY id DESC LIMIT 20', pid),
      sessionCount: (this.#db.get('SELECT count(*) n FROM player_sessions WHERE player_id=?', pid) as any).n,
      whitelisted: this.isWhitelisted(this.identifiers(pid) as any),
    }
  }

  /** Moves everything from one record to another (the license changed when hosting opened, for example). */
  merge(actor: Actor, fromId: number, intoId: number) {
    const from = this.player(fromId), into = this.player(intoId)
    if (from.id === into.id) throw bad('Choose two different players.')
    this.#db.tx(() => {
      // net: rows can exist on both sides
      this.#db.run('DELETE FROM player_identifiers WHERE player_id=?1 AND EXISTS(SELECT 1 FROM player_identifiers o WHERE o.player_id=?2 AND o.type=player_identifiers.type AND o.value=player_identifiers.value)', from.id, into.id)
      for (const t of ['player_identifiers', 'player_sessions', 'player_notes', 'bans', 'warns', 'whitelist', 'journal_logs']) this.#db.run(`UPDATE ${t} SET player_id=? WHERE player_id=?`, into.id, from.id)
      this.#db.run('UPDATE journal_logs SET target_id=? WHERE target_id=?', into.id, from.id)
      this.#db.run('UPDATE players SET playtime_seconds=playtime_seconds+?, first_seen_at=min(first_seen_at,?), last_seen_at=max(last_seen_at,?) WHERE id=?', from.playtime_seconds, from.first_seen_at, from.last_seen_at, into.id)
      this.#db.run('UPDATE players SET merged_into_id=? WHERE id=? OR merged_into_id=?', into.id, from.id, from.id)
      // An active ban must now cover the identifiers of both.
      for (const b of this.#db.all(`SELECT b.id FROM bans b WHERE b.player_id=? AND ${ACTIVE}`, into.id, Date.now()))
        this.#db.run("INSERT OR IGNORE INTO ban_identifiers SELECT ?, type, value FROM player_identifiers WHERE player_id=? AND bannable=1", b.id, into.id)
      this.#logs.audit(actor, { action: 'player.merge', targetType: 'player', targetId: into.id, targetName: into.name, before: { from: from.id, name: from.name } })
    })
    for (const b of this.activeBans().filter((b) => b.player_id === into.id)) this.onBan(b)
    return this.player(into.id)
  }

  // Bans ----------------------------------------------------------------------
  #ban(b: Row): Row {
    const now = Date.now()
    return { ...b, status: b.revoked_at ? 'revoked' : b.expires_at && b.expires_at <= now ? 'expired' : 'active',
      identifiers: this.#db.all('SELECT type, value FROM ban_identifiers WHERE ban_id=?', b.id), evidence: this.#db.all('SELECT e.*, a.username AS author FROM ban_evidence e LEFT JOIN admins a ON a.id=e.added_by WHERE ban_id=? ORDER BY e.id', b.id) }
  }
  banById(id: number | string) {
    const b = typeof id === 'number' ? this.#db.get(`${BAN_SELECT} WHERE b.id=?`, id) : this.#db.get(`${BAN_SELECT} WHERE b.public_id=? COLLATE NOCASE`, id)
    if (!b) throw missing('Ban'); return this.#ban(b)
  }
  listBans(q: { text?: string; status?: string; length?: string; author?: number; sort?: string; dir?: string; page?: number }) {
    const now = Date.now(), where = ['1=1'], p: (string | number)[] = []
    if (q.text) { where.push("(b.public_id LIKE ? ESCAPE '\\' OR b.reason LIKE ? ESCAPE '\\' OR p.name LIKE ? ESCAPE '\\' OR EXISTS(SELECT 1 FROM ban_identifiers i WHERE i.ban_id=b.id AND i.value LIKE ? ESCAPE '\\'))"); p.push(like(q.text), like(q.text), like(q.text), like(q.text.replace(/^[a-z0-9]{2,20}:/i, ''))) }
    if (q.status === 'active') { where.push(ACTIVE); p.push(now) }
    if (q.status === 'expired') { where.push('b.revoked_at IS NULL AND b.expires_at<=?'); p.push(now) }
    if (q.status === 'revoked') where.push('b.revoked_at IS NOT NULL')
    if (q.length === 'permanent') where.push('b.expires_at IS NULL')
    if (q.length === 'temporary') where.push('b.expires_at IS NOT NULL')
    if (q.author !== undefined) { where.push(q.author ? 'b.created_by=?' : 'b.created_by IS NULL'); if (q.author) p.push(q.author) }
    const dir = q.dir === 'asc' ? 'ASC' : 'DESC', order = ({ player: `p.name COLLATE NOCASE ${dir}`, author: `a.username COLLATE NOCASE ${dir}`, ends: `b.expires_at IS NULL ${dir}, b.expires_at ${dir}` } as Record<string, string>)[q.sort ?? ''] ?? `b.created_at ${dir}`
    const w = where.join(' AND ')
    return { total: this.#db.get(`SELECT count(*) n FROM bans b LEFT JOIN players p ON p.id=b.player_id WHERE ${w}`, ...p)!.n as number, pageSize: 50, authors: this.#db.all('SELECT DISTINCT a.id, a.username AS name FROM bans b JOIN admins a ON a.id=b.created_by ORDER BY a.username COLLATE NOCASE'),
      rows: this.#db.all(`${BAN_SELECT} WHERE ${w} ORDER BY ${order}, b.id DESC LIMIT 50 OFFSET ${50 * Math.max(0, (q.page ?? 1) - 1)}`, ...p).map((b) => this.#ban(b)) }
  }
  countActive() { return this.#db.get(`SELECT count(*) n FROM bans b WHERE ${ACTIVE}`, Date.now())!.n as number }
  activeBans() { return this.#db.all(`${BAN_SELECT} WHERE ${ACTIVE}`, Date.now()).map((b) => this.#ban(b)) }
  /** Lifted here while ZexM still holds its own copy. */
  liftedInGame() { return this.#db.all(`${BAN_SELECT} WHERE b.revoked_at IS NOT NULL AND b.engine_ban_id IS NOT NULL`).map((b) => this.#ban(b)) }
  findBan(ids: Identifier[]) {
    for (const i of ids.filter((i) => isStable(i.type))) {
      const b = this.#db.get(`${BAN_SELECT} JOIN ban_identifiers i ON i.ban_id=b.id WHERE i.type=? AND i.value=? AND ${ACTIVE} ORDER BY b.expires_at IS NULL DESC, b.expires_at DESC LIMIT 1`, i.type, i.value, Date.now())
      if (b) return this.#ban(b)
    }
    return null
  }

  ban(actor: Actor, input: BanInput) {
    const reason = input.reason.trim()
    if (!reason) throw bad('A reason is required.')
    if (reason.length > 500) throw bad('The reason is too long: 500 characters at most.')
    const d = input.durationSeconds
    if (d !== null && (!Number.isInteger(d) || d < 60 || d > 10 * 365 * 86400)) throw bad('Choose a duration between one minute and ten years, or permanent.')
    const player = input.playerId ? this.player(input.playerId) : null
    const ids = new Map<string, Identifier>()
    if (player) for (const i of this.identifiers(player.id)) if (i.bannable) ids.set(`${i.type}:${i.value}`, i as any)
    for (const i of parseIdentifiers(input.identifiers)) if (isStable(i.type)) ids.set(`${i.type}:${i.value}`, i)
    if (!ids.size) throw bad('Nothing to ban: give a player, or an identifier such as license:…')
    for (const i of ids.values()) if (i.type.startsWith('license')) {
      const a = this.#db.get('SELECT id, is_master FROM admins WHERE license=?', `license:${i.value}`)
      if (a?.id === actor.id && actor.id !== null) throw denied('You cannot ban yourself.')
      if (a?.is_master) throw denied('The master admin cannot be banned.')
    }
    const already = this.findBan([...ids.values()])
    if (already) throw conflict(`Already banned: ${already.public_id}. Revoke it first to change it.`)
    const now = Date.now()
    const ban = this.#db.tx(() => {
      const owner = player?.id ?? this.#ownerOf([...ids.values()])
      const { id } = this.#db.run('INSERT INTO bans(public_id,player_id,reason,internal_note,created_by,created_at,expires_at) VALUES (?,?,?,?,?,?,?)',
        `tmp-${randomInt(1e12)}`, owner, reason, input.note?.trim().slice(0, 2000) || null, actor.id, now, d === null ? null : now + d * 1000)
      this.#db.run('UPDATE bans SET public_id=? WHERE id=?', `WT-BAN-${1000 + id}`, id)
      for (const i of ids.values()) this.#db.run('INSERT INTO ban_identifiers VALUES (?,?,?)', id, i.type, i.value)
      for (const e of input.evidence ?? []) this.addEvidence(actor, id, e, false)
      const b = this.banById(id)
      this.#logs.audit(actor, { action: 'ban.create', targetType: 'player', targetId: b.player_id ?? undefined, targetName: b.player_name ?? [...ids.keys()][0], after: { ban: b.public_id, reason, expiresAt: b.expires_at } })
      this.#logs.write({ category: 'moderation', event: 'ban.create', severity: 'danger', playerId: b.player_id, message: `${b.player_name ?? 'An identifier'} was banned by ${actor.name} (${d === null ? 'permanent' : formatDuration(d)}): ${reason}`, data: { ban: b.public_id, by: actor.name, reason, expiresAt: b.expires_at } })
      return b
    })
    this.onBan(ban)
    return ban
  }
  #ownerOf(ids: Identifier[]) { for (const i of ids) { const r = this.#db.get('SELECT player_id FROM player_identifiers WHERE type=? AND value=? AND bannable=1', i.type, i.value); if (r) return r.player_id as number } return null }

  revoke(actor: Actor, id: number, reason: string) {
    const b = this.banById(id)
    if (b.status !== 'active') throw conflict(`This ban is already ${b.status}.`)
    if (!reason.trim()) throw bad('A reason is required to lift a ban.')
    this.#db.tx(() => {
      this.#db.run('UPDATE bans SET revoked_at=?, revoked_by=?, revoke_reason=? WHERE id=?', Date.now(), actor.id, reason.trim().slice(0, 500), id)
      this.#logs.audit(actor, { action: 'ban.revoke', targetType: 'player', targetId: b.player_id ?? undefined, targetName: b.player_name ?? b.public_id, before: { ban: b.public_id, reason: b.reason, expiresAt: b.expires_at }, after: { revokeReason: reason.trim() } })
      this.#logs.write({ category: 'moderation', event: 'ban.revoke', playerId: b.player_id, message: `${b.public_id} (${b.player_name ?? 'identifier'}) was lifted by ${actor.name}: ${reason.trim()}`, data: { ban: b.public_id, by: actor.name, reason: reason.trim() } })
    })
    const after = this.banById(id); this.onUnban(after); return after
  }
  addEvidence(actor: Actor, banId: number, e: { url?: string; note?: string }, audit = true) {
    const url = e.url?.trim() || null, note = e.note?.trim().slice(0, 2000) || null
    if (!url && !note) throw bad('Give a link or a note.')
    if (url && !/^https?:\/\/\S{3,1000}$/i.test(url)) throw bad('Evidence links must start with https://')
    this.#db.run('INSERT INTO ban_evidence(ban_id,url,note,added_by,created_at) VALUES (?,?,?,?,?)', banId, url, note, actor.id, Date.now())
    if (audit) this.#logs.audit(actor, { action: 'ban.evidence', targetType: 'ban', targetId: banId, after: { url, note } })
  }
  setEngineBan(id: number, engineId: number | null) { this.#db.run('UPDATE bans SET engine_ban_id=? WHERE id=?', engineId, id) }
  /** The text a refused player reads. ZexM shows plain text only. */
  banMessage(b: Row, serverName: string) {
    const left = b.expires_at ? formatDuration((b.expires_at - Date.now()) / 1000) : 'permanent'
    const url = this.#settings.value.moderation.appealUrl
    return [`You are banned from ${serverName}`, `Ban ID: ${b.public_id}`, `Reason: ${b.reason}`, b.expires_at ? `Time left: ${left}` : 'This ban is permanent', ...(url ? [`Appeal: ${url}`] : [])].join('\n')
  }

  // Templates -----------------------------------------------------------------
  templates() { return this.#db.all('SELECT * FROM ban_templates ORDER BY position, id') }
  saveTemplates(actor: Actor, list: { label: string; reason: string; durationSeconds: number | null }[]) {
    this.#db.tx(() => {
      this.#db.run('DELETE FROM ban_templates')
      list.forEach((t, i) => this.#db.run('INSERT INTO ban_templates(label,reason,duration_seconds,position) VALUES (?,?,?,?)', t.label, t.reason, t.durationSeconds, i))
      this.#logs.audit(actor, { action: 'ban.templates', after: { count: list.length } })
    })
    return this.templates()
  }

  // Warnings ------------------------------------------------------------------
  warn(actor: Actor, playerId: number, reason: string) {
    const p = this.player(playerId); reason = reason.trim()
    if (!reason) throw bad('A reason is required.')
    if (reason.length > 500) throw bad('The reason is too long: 500 characters at most.')
    return this.#db.tx(() => {
      const { id } = this.#db.run('INSERT INTO warns(public_id,player_id,reason,created_by,created_at) VALUES (?,?,?,?,?)', `tmp-${randomInt(1e12)}`, p.id, reason, actor.id, Date.now())
      this.#db.run('UPDATE warns SET public_id=? WHERE id=?', `WT-WARN-${1000 + id}`, id)
      const w = this.#db.get('SELECT * FROM warns WHERE id=?', id)!
      this.#logs.audit(actor, { action: 'warn.create', targetType: 'player', targetId: p.id, targetName: p.name, after: { warn: w.public_id, reason } })
      this.#logs.write({ category: 'moderation', event: 'warn.create', severity: 'warn', playerId: p.id, message: `${p.name} was warned by ${actor.name}: ${reason}`, data: { warn: w.public_id, by: actor.name, reason } })
      return w
    })
  }
  pendingWarns(playerId: number) { return this.#db.all('SELECT w.*, a.username AS author FROM warns w LEFT JOIN admins a ON a.id=w.created_by WHERE w.player_id=? AND w.acknowledged_at IS NULL AND w.revoked_at IS NULL ORDER BY w.id', playerId) }
  warnDelivered(id: number) { this.#db.run('UPDATE warns SET delivered_at=coalesce(delivered_at,?) WHERE id=?', Date.now(), id) }
  acknowledge(id: number, playerId: number) {
    const w = this.#db.get('SELECT * FROM warns WHERE id=? AND player_id=? AND acknowledged_at IS NULL', id, playerId); if (!w) return
    this.#db.run('UPDATE warns SET acknowledged_at=? WHERE id=?', Date.now(), id)
    this.#logs.write({ category: 'moderation', event: 'warn.acknowledged', playerId, message: `${this.player(playerId).name} acknowledged ${w.public_id}`, data: { warn: w.public_id } })
  }
  revokeWarn(actor: Actor, id: number) {
    const w = this.#db.get('SELECT w.*, p.name FROM warns w JOIN players p ON p.id=w.player_id WHERE w.id=?', id)
    if (!w) throw missing('Warning'); if (w.revoked_at) throw conflict('This warning is already revoked.')
    this.#db.run('UPDATE warns SET revoked_at=?, revoked_by=? WHERE id=?', Date.now(), actor.id, id)
    this.#logs.audit(actor, { action: 'warn.revoke', targetType: 'player', targetId: w.player_id, targetName: w.name, before: { warn: w.public_id, reason: w.reason } })
    return w.player_id as number
  }

  // Notes ---------------------------------------------------------------------
  addNote(actor: Actor, playerId: number, body: string, pinned = false) {
    const p = this.player(playerId); body = body.trim(); if (!body) throw bad('The note is empty.')
    const now = Date.now(), { id } = this.#db.run('INSERT INTO player_notes(player_id,author_id,body,pinned,created_at,updated_at) VALUES (?,?,?,?,?,?)', p.id, actor.id, body.slice(0, 5000), pinned ? 1 : 0, now, now)
    this.#logs.audit(actor, { action: 'note.create', targetType: 'player', targetId: p.id, targetName: p.name, after: { note: id, body: body.slice(0, 5000) } })
    return id
  }
  editNote(actor: Actor, id: number, others: boolean, patch: { body?: string; pinned?: boolean; deleted?: boolean }) {
    const n = this.#db.get('SELECT * FROM player_notes WHERE id=? AND deleted_at IS NULL', id); if (!n) throw missing('Note')
    // Pinning is shared housekeeping; the text belongs to its author.
    if ((patch.body !== undefined || patch.deleted) && n.author_id !== actor.id && !others) throw denied('Only its author can change this note.')
    const body = patch.body === undefined ? n.body : patch.body.trim().slice(0, 5000); if (!body) throw bad('The note is empty.')
    this.#db.run('UPDATE player_notes SET body=?, pinned=?, updated_at=?, deleted_at=? WHERE id=?', body, (patch.pinned ?? !!n.pinned) ? 1 : 0, patch.body === undefined ? n.updated_at : Date.now(), patch.deleted ? Date.now() : null, id)
    this.#logs.audit(actor, { action: patch.deleted ? 'note.delete' : 'note.edit', targetType: 'player', targetId: n.player_id, targetName: this.player(n.player_id).name, before: { note: id, body: n.body, pinned: !!n.pinned }, after: patch.deleted ? undefined : { body, pinned: patch.pinned ?? !!n.pinned } })
    return n.player_id as number
  }

  // Whitelist -----------------------------------------------------------------
  isWhitelisted(ids: Identifier[]) { return ids.some((i) => isStable(i.type) && this.#db.get('SELECT 1 FROM whitelist WHERE type=? AND value=? AND (expires_at IS NULL OR expires_at>?)', i.type, i.value, Date.now())) }
  whitelist() {
    return { entries: this.#db.all('SELECT w.*, p.name AS player_name, a.username AS author FROM whitelist w LEFT JOIN players p ON p.id=w.player_id LEFT JOIN admins a ON a.id=w.added_by ORDER BY w.id DESC'),
      requests: this.#db.all('SELECT r.*, a.username AS decider FROM whitelist_requests r LEFT JOIN admins a ON a.id=r.decided_by ORDER BY r.status=\'pending\' DESC, r.id DESC LIMIT 200') }
  }
  whitelistAdd(actor: Actor, identifier: string, expiresAt: number | null = null) {
    const [i] = parseIdentifiers([identifier]); if (!i || !isStable(i.type)) throw bad('Give an identifier such as license:… or discord:…')
    const playerId = this.#ownerOf([i])
    this.#db.run('INSERT INTO whitelist(type,value,player_id,added_by,created_at,expires_at) VALUES (?,?,?,?,?,?) ON CONFLICT(type,value) DO UPDATE SET expires_at=excluded.expires_at, player_id=excluded.player_id', i.type, i.value, playerId, actor.id, Date.now(), expiresAt)
    if (i.type === 'license') this.#db.run("UPDATE whitelist_requests SET status='approved', decided_at=?, decided_by=? WHERE license=? AND status='pending'", Date.now(), actor.id, identifier)
    this.#logs.audit(actor, { action: 'whitelist.add', targetType: 'identifier', targetId: identifier, targetName: playerId ? this.player(playerId).name : identifier })
  }
  whitelistRemove(actor: Actor, id: number) {
    const w = this.#db.get('SELECT * FROM whitelist WHERE id=?', id); if (!w) throw missing('Whitelist entry')
    this.#db.run('DELETE FROM whitelist WHERE id=?', id)
    this.#logs.audit(actor, { action: 'whitelist.remove', targetType: 'identifier', targetId: `${w.type}:${w.value}`, targetName: w.player_id ? this.player(w.player_id).name : `${w.type}:${w.value}` })
  }
  whitelistToggle(actor: Actor, playerId: number, on: boolean) {
    const p = this.player(playerId), ids = this.identifiers(p.id).filter((i) => i.bannable)
    const license = ids.find((i) => i.type === 'license') ?? ids[0]; if (!license) throw bad('This player has no identifier to whitelist.')
    if (on) this.whitelistAdd(actor, `${license.type}:${license.value}`)
    else for (const i of ids) { const w = this.#db.get('SELECT id FROM whitelist WHERE type=? AND value=?', i.type, i.value); if (w) this.whitelistRemove(actor, w.id) }
  }
  requestAccess(license: string, name: string) {
    const old = this.#db.get("SELECT code FROM whitelist_requests WHERE license=? AND status='pending'", license); if (old) return old.code as string
    for (;;) {
      const code = Array.from({ length: 6 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[randomInt(31)]).join('')
      if (this.#db.run('INSERT OR IGNORE INTO whitelist_requests(code,license,name,requested_at) VALUES (?,?,?,?)', code, license, name.slice(0, 64), Date.now()).changes) return code
    }
  }
  decideRequest(actor: Actor, id: number, approve: boolean) {
    const r = this.#db.get("SELECT * FROM whitelist_requests WHERE id=? AND status='pending'", id); if (!r) throw missing('Pending request')
    if (approve) return this.whitelistAdd(actor, r.license)
    this.#db.run("UPDATE whitelist_requests SET status='denied', decided_at=?, decided_by=? WHERE id=?", Date.now(), actor.id, id)
    this.#logs.audit(actor, { action: 'whitelist.deny', targetType: 'identifier', targetId: r.license, targetName: r.name })
  }
  linkDiscord(code: string, discordId: string) {
    const r = this.#db.get("SELECT * FROM whitelist_requests WHERE code=? AND status='pending'", code.trim().toUpperCase()); if (!r) return null
    this.#db.tx(() => {
      this.#db.run('DELETE FROM discord_links WHERE discord_id=? OR license=?', discordId, r.license)
      this.#db.run('INSERT INTO discord_links VALUES (?,?,?)', discordId, r.license, Date.now())
      this.#db.run('DELETE FROM whitelist_requests WHERE id=?', r.id)
      this.#logs.audit(SYSTEM, { action: 'discord.link', targetType: 'identifier', targetId: r.license, targetName: r.name, after: { discordId } })
    })
    return r.name as string
  }
  discordOf(ids: Identifier[]) { return ids.find((i) => i.type === 'discord')?.value ?? (this.#db.get('SELECT discord_id FROM discord_links WHERE license=?', `license:${ids.find((i) => i.type === 'license')?.value}`)?.discord_id as string | undefined) ?? null }

  // Connection ----------------------------------------------------------------
  /** Players banned today on the same Internet connection. A hint for the staff, never a reason to refuse. */
  sameConnectionAsBanned(ids: Identifier[], playerId: number) {
    const net = ids.find((i) => i.type === 'net'); if (!net) return []
    return this.#db.all(`SELECT DISTINCT p.id, p.name, b.public_id FROM player_identifiers i JOIN players p ON p.id=i.player_id JOIN bans b ON b.player_id=p.id AND ${ACTIVE} WHERE i.type='net' AND i.value=? AND i.player_id<>? AND i.last_seen_at>?`, Date.now(), net.value, playerId, Date.now() - NET_LIFE)
  }
  openSession(playerId: number, serverId: number) { this.#db.run('INSERT INTO player_sessions(player_id,server_id,joined_at) VALUES (?,?,?)', playerId, serverId, Date.now()) }
  closeSession(playerId: number, reason: string) { this.#db.run('UPDATE player_sessions SET left_at=?, drop_reason=? WHERE player_id=? AND left_at IS NULL', Date.now(), reason.slice(0, 300), playerId) }
  closeAllSessions(reason: string) { this.#db.run('UPDATE player_sessions SET left_at=max(joined_at,(SELECT last_seen_at FROM players p WHERE p.id=player_id)), drop_reason=? WHERE left_at IS NULL', reason) }
  addPlaytime(playerId: number, seconds: number) { this.#db.run('UPDATE players SET playtime_seconds=playtime_seconds+?, last_seen_at=? WHERE id=?', seconds, Date.now(), playerId) }
}
const BAN_SELECT = 'SELECT b.*, p.name AS player_name, a.username AS author, r.username AS revoker FROM bans b LEFT JOIN players p ON p.id=b.player_id LEFT JOIN admins a ON a.id=b.created_by LEFT JOIN admins r ON r.id=b.revoked_by'
