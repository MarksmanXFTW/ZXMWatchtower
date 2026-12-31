// Watchtower by marksmanx
import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { ANNOUNCE_STYLES, GAME_ACTIONS, type AnnounceStyle, type Capability, type GameAction, type JournalCategory, type OnlinePlayer, type Order, type OrderResult, type OrderType, type Severity } from '@watchtower/protocol'
import { actorOf, can, type Admin, type Auth } from './auth.ts'
import { same, sha256 } from './crypto.ts'
import type { Db, Row } from './db.ts'
import { AppError, bad, conflict, denied } from './errors.ts'
import type { Logs } from './logs.ts'
import { parseIdentifiers, type Identifier, type Moderation } from './moderation.ts'
import type { SettingsStore } from './settings.ts'

const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '')
/** One line, without the letters that hide or turn text. Null when nothing is left. */
const line = (v: unknown, max: number) => str(v, max).replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu, ' ').trim() || null
/** A place on the map, or null. */
const place = (v: any) => { const c = [v?.x, v?.y, v?.z]; return c.every((n) => typeof n === 'number' && Math.abs(n) < 1e6) ? { x: c[0] as number, y: c[1] as number, z: c[2] as number } : null }
const num = (v: unknown, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d)

/** Talks to the "watchtower" resource. Emits 'players', 'status', 'resources', 'player' (id). */
export class Bridge extends EventEmitter {
  caps: Record<string, Capability> = {}
  version = ''
  resources: Record<string, string> = {}
  resourceErrors: Record<string, string> = {}
  online = new Map<number, OnlinePlayer & { ids: Identifier[] }>()
  delay: number | null = null
  worst: number | null = null
  lastSeen = 0
  #queue: Order[] = []
  #waiting = new Map<string, { done: (r: OrderResult) => void; timer: NodeJS.Timeout }>()
  #poll: ((o: Order[]) => void) | null = null
  #boot = ''
  #wasUp = false
  #recentDeaths = new Map<number, number>()
  #refusals = new Map<number, number>()
  #playCarry = new Map<number, number>()
  /** Asks Discord whether this person is a member. Set by the bot. */
  discordAllows: (discordId: string) => Promise<boolean> = async () => false
  serverName: () => string = () => 'this server'
  moderate!: Moderator
  #db: Db; #auth: Auth; #mod: Moderation; #logs: Logs; #settings: SettingsStore; #token: string
  #timer: NodeJS.Timeout

  constructor(o: { db: Db; auth: Auth; mod: Moderation; logs: Logs; settings: SettingsStore; token: string }) {
    super()
    this.#db = o.db; this.#auth = o.auth; this.#mod = o.mod; this.#logs = o.logs; this.#settings = o.settings; this.#token = o.token
    o.mod.closeAllSessions('Watchtower restarted')
    this.#timer = setInterval(() => { if (this.up !== this.#wasUp) { this.#wasUp = this.up; if (!this.up) this.#clearPlayers('Server stopped'); this.emit('status') } }, 1000)
  }
  close() { clearInterval(this.#timer); this.#poll?.([]) }
  get up() { return Date.now() - this.lastSeen < 35_000 }
  heartbeat = () => (this.lastSeen ? { at: this.lastSeen, delay: this.up ? this.delay : null, worst: this.up ? this.worst : null, players: this.online.size } : null)
  onlineMap() { return new Map([...this.online.values()].map((p) => [p.serverId, p.playerId])) }
  serverIdOf(playerId: number) { for (const p of this.online.values()) if (p.playerId === playerId) return p.serverId; return null }
  /** The server is known to be off: do not wait for the heartbeat to go stale. */
  serverStopped() { this.lastSeen = 0; this.#clearPlayers('Server stopped'); this.#wasUp = false; this.emit('status') }

  // Orders --------------------------------------------------------------------
  order(type: OrderType, data: Record<string, unknown>, ms = 8000): Promise<OrderResult> {
    if (!this.up) return Promise.resolve({ id: '', ok: false, error: 'The in-game resource is not connected.' })
    const o: Order = { id: randomUUID(), type, data, expiresAt: Date.now() + ms }
    return new Promise((r) => {
      const done = (x: OrderResult) => { clearTimeout(timer); this.#waiting.delete(o.id); this.#queue = this.#queue.filter((q) => q.id !== o.id); r(x) }
      const timer = setTimeout(() => done({ id: o.id, ok: false, error: 'The server did not answer in time.' }), ms)
      this.#waiting.set(o.id, { done, timer }); this.#queue.push(o); this.#flush()
    })
  }
  #flush() { if (this.#poll && this.#queue.length) { const f = this.#poll; this.#poll = null; f(this.#queue.splice(0)) } }

  // Settings and bans sent to the resource, which keeps them for when Watchtower is off
  config() {
    const s = this.#settings.value
    return { serverName: this.serverName(), appealUrl: s.moderation.appealUrl, failClosed: s.moderation.failClosed, whitelist: s.whitelist.mode, warnHoldSeconds: s.moderation.warnHoldSeconds, mirrorBans: s.moderation.mirrorBans }
  }
  banForGame = (b: Row) => ({ id: b.id, publicId: b.public_id, reason: b.reason, expiresAt: b.expires_at, engineId: b.engine_ban_id, name: b.player_name, author: b.author ?? 'Watchtower', ids: b.identifiers.map((i: Identifier) => `${i.type}:${i.value}`) })

  // Routes --------------------------------------------------------------------
  routes(app: FastifyInstance) {
    app.addHook('onRequest', async (req) => {
      const h = req.headers.authorization ?? ''
      if (!h.startsWith('Bearer ') || !same(h.slice(7), this.#token)) throw new AppError(401, 'bad_token', 'Wrong bridge token.')
      if (req.headers.origin) throw denied()   // a web page has no business here
    })
    app.post<{ Body: any }>('/hello', async ({ body }: { body: any }) => {
      this.version = str(body.version, 20); this.caps = typeof body.caps === 'object' && body.caps ? body.caps : {}
      this.#seen()
      if (str(body.boot) !== this.#boot) { this.#boot = str(body.boot); this.#clearPlayers('Server restarted'); this.#queue = [] }
      this.#state(body)
      const here = new Set<number>()
      for (const p of Array.isArray(body.players) ? body.players : []) { here.add(num(p.id)); if (!this.online.has(num(p.id))) this.#join(p, true) }
      for (const id of [...this.online.keys()]) if (!here.has(id)) this.#leave(id, 'Left while Watchtower was away')
      this.emit('status'); this.emit('players')
      return { config: this.config(), bans: this.#mod.activeBans().map(this.banForGame), lifted: this.#mod.liftedInGame().map(this.banForGame), admins: this.#menuLicenses(), adminsKey: this.#adminsKey() }
    })
    app.post<{ Body: any }>('/connect', async ({ body }: { body: any }) => this.#connect(str(body.name, 100), parseIdentifiers(body.identifiers)))
    app.post<{ Body: any }>('/events', async ({ body }: { body: any }) => {
      this.#seen()
      for (const e of Array.isArray(body.events) ? body.events.slice(0, 500) : []) { try { this.#event(e) } catch (err) { console.error('Bad event from the resource:', (err as Error).message) } }
      if (!body.state) return { ok: true }
      this.#state(body.state)
      return { ok: true, config: this.config(), admins: this.#menuLicenses(), adminsKey: this.#adminsKey() }
    })
    app.post<{ Body: any }>('/poll', async ({ body }: { body: any }, reply) => {
      this.#seen()
      for (const r of Array.isArray(body.results) ? body.results : []) this.#waiting.get(str(r.id))?.done({ id: str(r.id), ok: r.ok === true, error: str(r.error) || undefined, ...(r.data ? { data: r.data } : {}) } as OrderResult)
      this.#poll?.([])
      const orders = await new Promise<Order[]>((r) => {
        const f = (o: Order[]) => { clearTimeout(t); if (this.#poll === f) this.#poll = null; r(o) }
        const t = setTimeout(() => f([]), 25_000)
        this.#poll = f; reply.raw.on('close', () => f([])); this.#flush()
      })
      this.#seen()
      return { orders }
    })
    app.post<{ Body: any }>('/menu', async ({ body }: { body: any }) => {
      const a = this.#admin(num(body.source)); if (!a || !can(a, 'menu.open')) return { allowed: false }
      return { allowed: true, admin: a.username, master: a.isMaster, permissions: [...a.permissions], templates: this.#mod.templates(), favorites: this.favorites(a.id), players: Object.fromEntries([...this.online.values()].map((p) => [p.serverId, { playerId: p.playerId, ...this.#flags(p.playerId) }])) }
    })
    app.post<{ Body: any }>('/action', async ({ body }: { body: any }) => {
      try { return { ok: true, ...(await this.#action(body)) } }
      catch (e) { if (e instanceof AppError) return { ok: false, error: e.message }; throw e }
    })
    app.post<{ Body: any }>('/staff', async ({ body }: { body: any }) => {
      try { return { ok: true, data: this.#staff(body) } }
      catch (e) { if (e instanceof AppError) return { ok: false, error: e.message }; throw e }
    })
  }
  /** What a staff menu in the game may read and change here. The same rights as in the panel, checked for the admin behind the license. */
  #staff(b: any): unknown {
    const a = this.#admin(num(b.source)); if (!a || !can(a, 'menu.open')) throw denied()
    const d = b.data ?? {}, need = (p: Parameters<typeof can>[1]) => { if (!can(a, p)) throw denied() }
    const player = () => { const id = this.online.get(num(d.serverId))?.playerId ?? num(d.playerId); if (!id) throw conflict('This player has left.'); return this.#mod.player(id).id as number }
    const ban = (x: Row) => ({ id: x.id, publicId: x.public_id, playerId: x.player_id, player: x.player_name, reason: x.reason, author: x.author, at: x.created_at, expiresAt: x.expires_at, status: x.status, revoker: x.revoker, revokeReason: x.revoke_reason, note: x.internal_note })
    switch (b.what) {
      case 'history': {
        need('players.view'); const x = this.#mod.dossier(player())
        return { playerId: x.player.id, name: x.player.name, playtime: x.player.playtime_seconds, firstSeen: x.player.first_seen_at, lastSeen: x.player.last_seen_at, sessions: x.sessionCount, whitelisted: x.whitelisted,
          bans: x.bans.slice(0, 20).map(ban), warns: x.warns.slice(0, 30).map((w) => ({ id: w.id, publicId: w.public_id, reason: w.reason, author: w.author, at: w.created_at, seen: !!w.acknowledged_at, revoked: !!w.revoked_at, revoker: w.revoker })),
          notes: x.notes.slice(0, 30).map((n) => ({ id: n.id, body: String(n.body).slice(0, 1000), author: n.author, at: n.created_at, pinned: !!n.pinned })) }
      }
      case 'players': need('players.view'); return this.#mod.searchPlayers({ text: str(d.text, 100) || undefined }, this.onlineMap()).rows.slice(0, 30).map((p) => ({ playerId: p.id, name: p.name, lastSeen: p.last_seen_at, ban: p.ban, warns: p.warns }))
      case 'bans': { need('players.view'); const r = this.#mod.listBans({ text: str(d.text, 100) || undefined, status: str(d.status, 20) || undefined, page: num(d.page, 1) || 1 }); return { total: r.total, active: this.#mod.countActive(), rows: r.rows.map(ban) } }
      case 'ban': return ban(this.moderate.ban(a, 'game', { playerId: player(), reason: str(d.reason, 501), durationSeconds: d.permanent === true ? null : num(d.durationSeconds, -1) }))
      case 'unban': return ban(this.moderate.revoke(a, 'game', num(d.id), str(d.reason, 500)))
      case 'unwarn': need('warns.revoke'); this.emit('player', this.#mod.revokeWarn(actorOf(a, 'game'), num(d.id))); return null
      case 'note': { need('notes.write'); const id = player(), text = str(d.text, 5000).trim(); if (!text) throw bad('The note is empty.'); this.#mod.addNote(actorOf(a, 'game'), id, text); this.emit('player', id); return null }
      case 'logs': need('logs.view'); return this.#logs.search({ category: str(d.category, 100) || undefined, text: str(d.text, 100) || undefined, limit: 150 }).map((r) => ({ id: r.id, at: r.at, category: r.category, event: r.event, severity: r.severity, player: r.player_name, target: r.target_name, message: r.message, data: r.data }))
      case 'admins': need('admins.manage'); return this.#auth.list().filter((x) => !/ \(removed \d+\)$/.test(x.username)).map((x) => ({ username: x.username, master: x.isMaster, disabled: x.disabled, license: x.license, permissions: [...x.permissions] }))
    }
    throw bad('Unknown question.')
  }
  /** Changes when an admin, or what they may do, changes: the game then asks again. */
  #adminsKey() { return sha256(JSON.stringify(this.#auth.list().map((a) => [a.id, a.username, a.license, a.isMaster, a.disabled, [...a.permissions].sort()]))).slice(0, 16) }
  #menuLicenses() { return this.#auth.list().filter((a) => a.license && !a.disabled && can(a, 'menu.open')).map((a) => a.license) }
  /** Active warnings and all bans of someone who is online. */
  recount(playerId: number) { for (const p of this.online.values()) if (p.playerId === playerId) { const f = this.#flags(playerId) as any; p.warns = f.warns ?? 0; p.bans = f.bans ?? 0 } }
  get flagged() { let n = 0; for (const p of this.online.values()) if (p.warns || p.bans) n++; return n }
  #flags(id: number) { return this.#db.get('SELECT (SELECT count(*) FROM warns WHERE player_id=p.id AND revoked_at IS NULL) AS warns, (SELECT count(*) FROM bans WHERE player_id=p.id) AS bans, playtime_seconds AS playtime FROM players p WHERE p.id=?', id) ?? {} }
  favorites(adminId: number) { return this.#db.all('SELECT * FROM teleport_favorites WHERE admin_id=? OR admin_id IS NULL ORDER BY label COLLATE NOCASE', adminId) }
  #seen() { const was = this.up; this.lastSeen = Date.now(); if (!was) { this.#wasUp = true; this.emit('status') } }
  /** The admin is found from the license the server gave at join, never from the message. */
  #admin(serverId: number): Admin | null { const l = this.online.get(serverId)?.ids.find((i) => i.type === 'license'); return l ? this.#auth.byLicense(`license:${l.value}`) : null }

  async #action(b: any): Promise<Record<string, unknown>> {
    const source = num(b.source), a = this.#admin(source)
    if (!a || !can(a, 'menu.open')) throw denied()
    const actor = actorOf(a, 'game'), data = b.data ?? {}
    if (b.action === 'favorite.add') {
      if (!can(a, 'menu.self')) throw denied()
      const label = str(data.label, 40).trim(); if (!label) throw bad('Give this place a name.')
      this.#db.run('INSERT INTO teleport_favorites(admin_id,label,x,y,z,heading) VALUES (?,?,?,?,?,?)', a.id, label, num(data.x), num(data.y), num(data.z), num(data.heading)); return { favorites: this.favorites(a.id) }
    }
    if (b.action === 'favorite.remove') { this.#db.run('DELETE FROM teleport_favorites WHERE id=? AND admin_id=?', num(data.id), a.id); return { favorites: this.favorites(a.id) } }
    const def = (GAME_ACTIONS as Record<string, { perm: any; target?: true; moderation?: true }>)[b.action]
    if (!def || !Object.hasOwn(GAME_ACTIONS, b.action)) throw bad('Unknown action.')
    const target = def.target ? this.online.get(num(b.target)) : undefined
    if (!can(a, def.perm)) { this.#logs.audit(actor, { action: `game.${b.action}`, outcome: 'denied', targetName: target?.name }); throw denied() }
    if (def.target && !target) throw conflict('This player has left.')
    if (def.moderation) switch (b.action as GameAction) {
      case 'player.message': await this.moderate.message(a, 'game', target!.playerId, str(data.text, 500), true); return {}
      case 'player.kick': await this.moderate.kick(a, 'game', target!.playerId, str(data.reason, 500), true); return {}
      case 'player.warn': this.moderate.warn(a, 'game', target!.playerId, str(data.reason, 501)); return {}
      case 'player.ban': return { ban: this.moderate.ban(a, 'game', { playerId: target!.playerId, reason: str(data.reason, 501), durationSeconds: data.permanent === true ? null : num(data.durationSeconds, -1) }).public_id }
      case 'all.announce': await this.moderate.announce(actor, str(data.text, 500), true, Object.hasOwn(ANNOUNCE_STYLES, data.style) ? data.style : 'info'); return {}
    }
    this.#logs.audit(actor, { action: `game.${b.action}`, targetType: target ? 'player' : undefined, targetId: target?.playerId, targetName: target?.name, after: Object.keys(data).length ? data : undefined })
    return {}
  }

  // Joining -------------------------------------------------------------------
  async #connect(name: string, ids: Identifier[]) {
    this.#seen()
    const refuse = (message: string, why: string, playerId: number | null, data?: unknown) => { this.#logs.write({ category: 'connection', event: 'connection.refused', severity: 'warn', playerId, message: `${name || 'Someone'} was refused: ${why}`, data }); return { allow: false, message } }
    const license = ids.find((i) => i.type === 'license') ?? ids.find((i) => i.type !== 'net')
    if (!license) return refuse('Your ZexM identity could not be read. Please try again.', 'no identifier', null)
    const playerId = this.#mod.identify(name, ids)
    const ban = this.#mod.findBan(this.#mod.identifiers(playerId) as any) ?? this.#mod.findBan(ids)
    if (ban) return refuse(this.#mod.banMessage(ban, this.serverName()), `banned (${ban.public_id})`, playerId, { ban: ban.public_id })
    const mode = this.#settings.value.whitelist.mode
    if (mode === 'off' || (license.type === 'license' && this.#auth.byLicense(`license:${license.value}`))) return { allow: true }
    if (mode === 'admin') return refuse(`${this.serverName()} is closed for maintenance.`, 'admins only', playerId)
    if (this.#mod.isWhitelisted(ids)) return { allow: true }
    if (mode === 'discord') { const d = this.#mod.discordOf(ids); if (d && (await this.discordAllows(d).catch(() => false))) return { allow: true } }
    const code = this.#mod.requestAccess(`license:${license.value}`, name)
    return refuse([`${this.serverName()} is whitelisted`, `Your code: ${code}`, mode === 'discord' ? `On our Discord, type /link ${code}` : 'Give this code to the staff to get access'].join('\n'), 'not on the whitelist', playerId, { code })
  }

  #join(p: any, quiet = false) {
    const ids = parseIdentifiers(p.identifiers), serverId = num(p.id), name = str(p.name, 100) || 'Unknown'
    const playerId = this.#mod.identify(name, ids)
    if (this.online.has(serverId)) return
    this.online.set(serverId, { serverId, playerId, name, ping: 0, bucket: 0, x: 0, y: 0, z: 0, alive: true, frozen: false, joinedAt: Date.now(), warns: 0, bans: 0, ids }); this.recount(playerId)
    this.#mod.openSession(playerId, serverId)
    if (!quiet) this.#logs.write({ category: 'connection', event: 'connection.join', playerId, message: `${name} joined`, data: { serverId } })
    // The door may have been open (Watchtower was off): check again.
    const ban = this.#mod.findBan(this.#mod.identifiers(playerId) as any)
    if (ban) { void this.order('kick', { serverId, reason: this.#mod.banMessage(ban, this.serverName()) }); return }
    for (const o of this.#mod.sameConnectionAsBanned(ids, playerId)) this.#logs.write({ category: 'anticheat', event: 'security.same_connection', severity: 'warn', playerId, targetId: o.id, message: `${name} shares an Internet connection with ${o.name}, who is banned (${o.public_id}). It can be someone else in the same home.` })
    for (const w of this.#mod.pendingWarns(playerId)) this.sendWarn(w)
    this.emit('players'); this.emit('player', playerId)
  }
  sendWarn(w: Row) {
    const serverId = this.serverIdOf(w.player_id); if (serverId === null) return
    void this.order('warn', { serverId, warnId: w.id, publicId: w.public_id, reason: w.reason, author: w.author ?? 'the staff' }).then((r) => { if (r.ok) { this.#mod.warnDelivered(w.id); this.emit('player', w.player_id) } })
  }
  #leave(serverId: number, reason: string) {
    const p = this.online.get(serverId); if (!p) return
    this.#mod.addPlaytime(p.playerId, Math.floor(this.#playCarry.get(serverId) ?? 0)); this.#playCarry.delete(serverId); this.#refusals.delete(serverId)
    this.online.delete(serverId); this.#mod.closeSession(p.playerId, reason)
    this.#logs.write({ category: 'connection', event: 'connection.leave', playerId: p.playerId, message: `${p.name} left${reason ? `: ${reason}` : ''}`, data: { reason, seconds: Math.round((Date.now() - p.joinedAt) / 1000) } })
    this.emit('players'); this.emit('player', p.playerId)
  }
  #clearPlayers(reason: string) { for (const id of [...this.online.keys()]) this.#leave(id, reason) }

  #state(s: any) {
    if (s.delay !== undefined) this.delay = num(s.delay)
    this.worst = s.worst === undefined ? null : num(s.worst)
    if (s.resources && typeof s.resources === 'object') { const j = JSON.stringify(s.resources); if (j !== JSON.stringify(this.resources)) { this.resources = JSON.parse(j); this.emit('resources') } }
    if (s.caps) this.caps = s.caps
    if (!Array.isArray(s.players)) return
    for (const p of s.players) {
      const o = this.online.get(num(p.id)); if (!o) continue
      Object.assign(o, { ping: num(p.ping), bucket: num(p.bucket), x: num(p.x), y: num(p.y), z: num(p.z), alive: p.alive !== false, frozen: p.frozen === true })
      const carry = (this.#playCarry.get(o.serverId) ?? 0) + Math.min(num(s.interval), 60)
      if (carry >= 60) { this.#mod.addPlaytime(o.playerId, Math.floor(carry)); this.#playCarry.set(o.serverId, carry % 1) } else this.#playCarry.set(o.serverId, carry)
      const refused = num(p.refusals), before = this.#refusals.get(o.serverId) ?? 0
      if (refused > before) this.#logs.write({ category: 'anticheat', event: 'anticheat.refused', severity: refused - before > 5 ? 'danger' : 'warn', playerId: o.playerId, message: `ZexM refused ${refused - before} movement${refused - before > 1 ? 's' : ''} of ${o.name}`, data: { total: refused } })
      this.#refusals.set(o.serverId, refused)
    }
    this.emit('players')
  }

  /** The number ZexM gave to the ban that is being imported right now. */
  importing: number | null = null
  /** A log of the Watchtower logger, from any resource of the server: nothing in it is taken for granted. */
  #playerLog(p: { name: string; ids: Identifier[] } | undefined, d: any, at: number) {
    const category = line(d.category, 64), message = line(d.message, 2000), resource = line(d.resource, 64)
    if (!category || !message || !resource) return
    const meta = d.metadata && typeof d.metadata === 'object' && !Array.isArray(d.metadata) ? d.metadata : {}, json = JSON.stringify(meta)
    const license = line(d.license, 200) ?? line(meta.license, 200) ?? p?.ids.find((i) => i.type === 'license')?.value ?? null, citizenId = line(meta.citizenId, 64)
    this.#logs.writePlayer({ at, license: license?.replace(/^license:/i, '') || null, citizenId, player: line(d.player, 100) ?? p?.name ?? null, resource, script: line(meta.resource, 64) ?? resource, category, message,
      coords: place(d.coords) ?? place(meta.coords),   // who has just left is no longer in the world: the script can give their last place
      metadata: json === '{}' ? null : json.length <= 8000 ? json : JSON.stringify({ resource: line(meta.resource, 64) ?? undefined, truncated: true }) })
  }
  #event(e: any) {
    const p = this.online.get(num(e.id)), at = Math.min(Date.now(), num(e.at, Date.now()) || Date.now()), data = e.data ?? {}
    const w = (category: JournalCategory, event: string, message: string, severity: Severity = 'info', targetId?: number | null) => this.#logs.write({ category, event, message, severity, playerId: p?.playerId, targetId, data, at })
    switch (e.type) {
      case 'join': return this.#join(e)
      case 'leave': return this.#leave(num(e.id), str(data.reason, 300))
      case 'player_log': return this.#playerLog(p, data, num(data.at) > 0 ? Math.min(at, Math.round(num(data.at) * 1000)) : at)
      case 'chat': return p && w('chat', 'chat.message', `${p.name}: ${str(data.text, 1000)}`)
      case 'death': {
        if (!p || Date.now() - (this.#recentDeaths.get(p.serverId) ?? 0) < 2000) return   // a bullet raises two events
        this.#recentDeaths.set(p.serverId, Date.now())
        const k = this.online.get(num(data.killer)), how = [data.weapon && `with ${str(data.weapon, 60)}`, data.distance && `from ${Math.round(num(data.distance))} m`].filter(Boolean).join(' ')
        return w('death', k && k !== p ? 'death.killed' : 'death.died', k && k !== p ? `${k.name} killed ${p.name} ${how}`.trim() : `${p.name} died${data.cause ? ` (${str(data.cause, 60)})` : ''}`, 'info', k?.playerId)
      }
      case 'explosion': return w('explosion', 'explosion', `${p ? `${p.name} caused an` : 'An'} explosion${data.kind ? ` (${str(data.kind, 60)})` : ''}`, 'warn')
      case 'resource': return w('resource', data.on ? 'resource.start' : 'resource.stop', `${str(data.name, 80)} ${data.on ? 'started' : 'stopped'}`)
      case 'warn_ack': if (p) { this.#mod.acknowledge(num(data.warnId), p.playerId); this.emit('player', p.playerId) } return
      case 'warn_shown': if (p) { this.#mod.warnDelivered(num(data.warnId)); this.emit('player', p.playerId) } return
      case 'mirrored': return void this.#mod.setEngineBan(num(data.banId), num(data.engineId) || null)
      case 'engine_unban': {   // lifted elsewhere, with the ZEX /unban command for example
        const b = this.#mod.findBan(parseIdentifiers([`license:${str(data.license).replace(/^license:/, '')}`])); if (!b || b.engine_ban_id !== num(data.engineId, -1)) return
        this.#mod.setEngineBan(b.id, null); return void this.#mod.revoke({ id: null, name: 'ZexM', origin: 'system' }, b.id, 'Lifted with another tool in the game.')
      }
      case 'engine_ban': {   // made elsewhere, with the ZEX /ban command for example
        const id = `license:${str(data.license).replace(/^license:/, '')}`; if (this.#mod.findBan(parseIdentifiers([id]))) return
        const secs = data.seconds ? Math.max(60, Math.round(num(data.seconds))) : null
        this.importing = num(data.engineId) || null   // read by onBan, which runs inside ban()
        let b: Row; try { b = this.#mod.ban({ id: null, name: str(data.author, 40) || 'ZexM', origin: 'system' }, { identifiers: [id], reason: str(data.reason, 480) || 'Banned in game', durationSeconds: secs === null ? null : Math.min(secs, 10 * 365 * 86400), note: 'Imported from the ZexM ban list.' }) } finally { this.importing = null }
        return void this.#mod.setEngineBan(b.id, num(data.engineId))
      }
    }
  }
}

/** Everything that acts on a player, whoever asks: panel, in-game menu or Discord. */
export class Moderator {
  #m: Moderation; #b: Bridge; #auth: Auth; #logs: Logs; #db: Db
  constructor(m: Moderation, b: Bridge, auth: Auth, logs: Logs, db: Db) {
    this.#m = m; this.#b = b; this.#auth = auth; this.#logs = logs; this.#db = db; b.moderate = this
    m.onBan = (ban) => {
      for (const p of [...b.online.values()]) if (p.playerId === ban.player_id || p.ids.some((i) => ban.identifiers.some((x: Identifier) => x.type === i.type && x.value === i.value))) void b.order('kick', { serverId: p.serverId, reason: m.banMessage(ban, b.serverName()) })
      void b.order('ban.add', { ...b.banForGame(ban), engineId: b.importing }).then((r: any) => r.ok && r.data?.engineId && m.setEngineBan(ban.id, num(r.data.engineId)))
      if (ban.player_id) b.emit('player', ban.player_id)
    }
    m.onUnban = (ban) => { if (ban.engine_ban_id) void b.order('ban.remove', b.banForGame(ban)).then((r) => r.ok && m.setEngineBan(ban.id, null)); else void b.order('ban.remove', b.banForGame(ban)); if (ban.player_id) b.emit('player', ban.player_id) }
  }
  #need(a: Admin, p: Parameters<typeof can>[1]) { if (!can(a, p)) throw denied() }
  #online(playerId: number) { const id = this.#b.serverIdOf(this.#m.player(playerId).id); if (id === null) throw conflict('This player is offline.'); return id }
  #protect(a: Admin, playerId: number) {
    for (const i of this.#m.identifiers(playerId)) if (i.type === 'license') { const t = this.#auth.byLicense(`license:${i.value}`); if (t?.isMaster && t.id !== a.id) throw denied('This action does not work on the master admin.') }
  }
  /** wait=false is for the in-game menu: the order goes out on another connection, so it must not hold this one. */
  async #send(type: OrderType, data: Record<string, unknown>, quick: boolean) { const p = this.#b.order(type, data); if (quick) return; const r = await p; if (!r.ok) throw conflict(r.error ?? 'The server refused.') }

  async message(a: Admin, origin: 'web' | 'game' | 'discord', playerId: number, text: string, quick = false) {
    this.#need(a, 'players.message'); text = text.trim(); if (!text) throw bad('The message is empty.')
    await this.#send('message', { serverId: this.#online(playerId), text: text.slice(0, 500), author: a.username }, quick)
    this.#logs.audit(actorOf(a, origin), { action: 'player.message', targetType: 'player', targetId: playerId, targetName: this.#m.player(playerId).name, after: { text } })
  }
  async kick(a: Admin, origin: 'web' | 'game' | 'discord', playerId: number, reason: string, quick = false) {
    this.#need(a, 'players.kick'); reason = reason.trim(); if (!reason) throw bad('A reason is required.')
    this.#protect(a, playerId); const p = this.#m.player(playerId)
    await this.#send('kick', { serverId: this.#online(playerId), reason: `You were kicked from ${this.#b.serverName()}\nReason: ${reason}` }, quick)
    this.#logs.audit(actorOf(a, origin), { action: 'player.kick', targetType: 'player', targetId: p.id, targetName: p.name, after: { reason } })
    this.#logs.write({ category: 'moderation', event: 'player.kick', severity: 'warn', playerId: p.id, message: `${p.name} was kicked by ${a.username}: ${reason}`, data: { by: a.username, reason } })
  }
  async simple(a: Admin, playerId: number, action: 'heal' | 'freeze', on?: boolean) {
    this.#need(a, action === 'heal' ? 'players.heal' : 'players.freeze')
    await this.#send(action, { serverId: this.#online(playerId), on }, false)
    this.#logs.audit(actorOf(a), { action: `player.${action}`, targetType: 'player', targetId: playerId, targetName: this.#m.player(playerId).name, after: action === 'freeze' ? { on } : undefined })
  }
  warn(a: Admin, origin: 'web' | 'game' | 'discord', playerId: number, reason: string) {
    this.#need(a, 'warns.create'); this.#protect(a, playerId)
    const w = this.#m.warn(actorOf(a, origin), playerId, reason); this.#b.sendWarn({ ...w, author: a.username }); this.#b.emit('player', w.player_id); return w
  }
  ban(a: Admin, origin: 'web' | 'game' | 'discord', input: Parameters<Moderation['ban']>[1]) {
    this.#need(a, input.durationSeconds === null ? 'bans.permanent' : 'bans.create')
    return this.#m.ban(actorOf(a, origin), input)
  }
  revoke(a: Admin, origin: 'web' | 'game' | 'discord', id: number, reason: string) { this.#need(a, 'bans.revoke'); return this.#m.revoke(actorOf(a, origin), id, reason) }
  /** One action on many people. Each one is checked, done and logged on its own. */
  async many(a: Admin, ids: number[], run: (id: number) => unknown) {
    const failed: { id: number; name: string; error: string }[] = []; let done = 0
    await Promise.all([...new Set(ids)].map(async (id) => { try { await run(id); done++ } catch (e) { if (!(e instanceof AppError)) throw e; let name = `Record ${id}`; try { name = this.#m.player(id).name } catch { /* unknown record */ } failed.push({ id, name, error: e.message }) } }))
    return { done, failed }
  }
  /** Everyone except the person who asks and the master admin. */
  async kickAll(a: Admin, reason: string) {
    this.#need(a, 'players.kick'); if (!reason.trim()) throw bad('A reason is required.')
    const stay = (p: { ids: Identifier[] }) => p.ids.some((i) => { const t = i.type === 'license' ? this.#auth.byLicense(`license:${i.value}`) : null; return t && (t.isMaster || t.id === a.id) })
    const all = [...this.#b.online.values()], go = all.filter((p) => !stay(p)); if (!go.length) throw conflict(all.length ? 'Only protected staff are connected.' : 'Nobody is connected.')
    this.#logs.audit(actorOf(a), { action: 'player.kick_all', after: { reason: reason.trim(), players: go.length } })
    return { ...(await this.many(a, go.map((p) => p.playerId), (id) => this.kick(a, 'web', id, reason))), stayed: all.length - go.length }
  }
  async announce(actor: Parameters<Logs['audit']>[0], text: string, quick = false, style: AnnounceStyle = 'info') {
    text = text.trim(); if (!text) throw bad('The announcement is empty.')
    await this.#send('announce', { text: text.slice(0, 500), author: actor.name, style }, quick)
    if (actor.id !== null) this.#logs.audit(actor, { action: 'server.announce', after: { text, style } })
    this.#logs.write({ category: 'server', event: 'server.announce', severity: style === 'urgent' ? 'warn' : 'info', message: `Announcement by ${actor.name}: ${text}` })
  }
}
