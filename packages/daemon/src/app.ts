// Watchtower by marksmanx
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, statfsSync, writeFileSync } from 'node:fs'
import { cpus, release, totalmem, type as osType, uptime } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify'
import fastifyStatic from '@fastify/static'
import { z } from 'zod'
import { ALL_PERMISSIONS, WEBHOOK_CATEGORIES, diffLines, type Diagnostics, type Permission, type Port, type ResourceInfo, type ServerStatus, type WebhookCategory } from '@watchtower/protocol'
import { Auth, actorOf, can, type Admin } from './auth.ts'
import { Backups } from './backups.ts'
import { Bot } from './bot.ts'
import { Bridge, Moderator } from './bridge.ts'
import { ConfigFiles, maskSecrets, scanResources, tokenize, validate, withConvar } from './cfg.ts'
import { Vault, randomToken, same, sha256 } from './crypto.ts'
import { Db } from './db.ts'
import { Webhooks } from './discord.ts'
import { AppError, bad, conflict, denied, missing } from './errors.ts'
import { Hub } from './hub.ts'
import { Logs } from './logs.ts'
import { Moderation } from './moderation.ts'
import { builtinRecipes, checkServer, deploy, describeStep, findPackage, findServers, installResource, parseRecipe, recipeFromUrl, resourceSource, type Recipe } from './recipes.ts'
import { Scheduler } from './schedule.ts'
import { GameServer, portOpen } from './server.ts'
import { ResourceHealth } from './health.ts'
import { Updates, repoOf } from './updates.ts'
import { SettingsSchema, SettingsStore } from './settings.ts'

export interface Options { dataDir: string; host: string; port: number; tls?: { cert: string; key: string }; allowedHosts?: string[]; webhookRule?: RegExp; quiet?: boolean }
const ABOUT = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'))
export const VERSION = ABOUT.version as string
const HERE = dirname(fileURLToPath(import.meta.url)), WEB = join(HERE, '..', '..', 'web', 'dist')
const COOKIE = 'wt_session'
/** The settings Watchtower's in-game tools need in config.cfg. */
export const GAME_SETTINGS: [string, string, string][] = [
  ['6m_natives_joueur', '1', 'Freeze, revive, health, god mode and death logs'],
  ['6m_outils', '1', 'NoClip, spectate, name tags, clear area and explosion logs'],
  ['6m_demarches', '1', 'Drunk walk'],
  ['6m_feu_script', '1', 'Set on fire'],
  ['6m_synchro_explosions', '1', 'Explosion logs'],
]

export async function createApp(o: Options) {
  if (!/^(127\.0\.0\.1|localhost|::1)$/.test(o.host) && !o.tls) throw new Error('Opening Watchtower to the network needs HTTPS. Set WT_TLS_CERT and WT_TLS_KEY, or keep WT_HOST at 127.0.0.1.')
  mkdirSync(o.dataDir, { recursive: true })
  const tokenFile = join(o.dataDir, 'bridge.token')
  if (!existsSync(tokenFile)) writeFileSync(tokenFile, randomToken(), { mode: 0o600 })
  const bridgeToken = readFileSync(tokenFile, 'utf8').trim()

  const db = new Db(join(o.dataDir, 'watchtower.sqlite')), vault = new Vault(join(o.dataDir, 'secret.key'))
  const settings = new SettingsStore(db), logs = new Logs(db), auth = new Auth(db, logs)
  const cfg = new ConfigFiles(() => settings.value.server.dir)
  /** What the config files say, read again every 5 seconds at most. */
  let cachedName = { at: 0, name: 'ZexM server', local: '127.0.0.1:30120', port: 30120, max: null as number | null }
  const fromCfg = () => {
    if (Date.now() - cachedName.at > 5000) {
      const next = { at: Date.now(), name: 'ZexM server', local: '127.0.0.1:30120', port: 30120, max: null as number | null }
      try { next.name = cfg.hostname(); next.port = cfg.port(); const h = /^(.*):\d+$/.exec(cfg.convar('endpoint_add_tcp') ?? '')?.[1]; next.local = `${!h || /^(0\.0\.0\.0|\[?::\]?)$/.test(h) ? '127.0.0.1' : h}:${next.port}`; next.max = Number(cfg.convar('sv_maxclients')) || null } catch { /* unreadable */ }
      cachedName = next
    }
    return cachedName
  }
  const serverName = () => fromCfg().name
  const mod = new Moderation(db, logs, settings), server = new GameServer({ db, cfg, settings, logs, dataDir: o.dataDir })
  const webhooks = new Webhooks(db, vault, logs, serverName, o.webhookRule)
  const bridge = new Bridge({ db, auth, mod, logs, settings, token: bridgeToken }); bridge.serverName = serverName
  const act = new Moderator(mod, bridge, auth, logs, db), schedule = new Scheduler(db, server, act, logs), backups = new Backups(join(o.dataDir, 'backups'), db, cfg, logs, settings)
  const bot = new Bot({ settings, vault, auth, mod, act, bridge, server })
  const updates = new Updates({ root: fileURLToPath(new URL('../../..', import.meta.url)), db, version: VERSION, repo: repoOf(ABOUT.repository), launched: process.env.WT_LAUNCHER === '1', enabled: () => settings.value.updates.check })
  const scheme = o.tls ? 'https' : 'http'
  let port = o.port, innerPort = 0
  /** The game server always talks plain HTTP on this PC: it does not know a private certificate. */
  const bridgeUrl = () => `http://127.0.0.1:${o.tls ? innerPort : port}/bridge/v1`
  server.heartbeat = bridge.heartbeat
  server.childEnv = () => ({ WT_BRIDGE_TOKEN: bridgeToken, WT_BRIDGE_URL: bridgeUrl() })
  /** For a server that Watchtower does not start itself. Kept out of the editor, the backups and the diffs. */
  const secretsFile = () => join(settings.value.server.dir, 'watchtower-secrets.cfg')
  const writeSecrets = () => writeFileSync(secretsFile(), `# Written by Watchtower. It opens the connection between this server and Watchtower: do not share it.\nset wt_bridge_url "${bridgeUrl()}"\nset wt_bridge_token "${bridgeToken}"\n`, { mode: 0o600 })
  schedule.onDaily = (d) => { backups.daily(d); if (d.getHours() === 4 && d.getMinutes() === 10) { logs.prune(settings.value.logs.journalDays); mod.pruneNet(); db.run('DELETE FROM telemetry WHERE at<?', Date.now() - 14 * 86400_000) } }

  // Fastify -------------------------------------------------------------------
  const app = Fastify({ logger: false, bodyLimit: 2 << 20, trustProxy: false, ...(o.tls ? { https: { cert: readFileSync(o.tls.cert), key: readFileSync(o.tls.key) } } : {}) } as any) as unknown as FastifyInstance
  const hosts = new Set(['127.0.0.1', 'localhost', '[::1]', ...(o.allowedHosts ?? [])])
  const hostOk = (h = '') => hosts.has(h.replace(/:\d+$/, '').toLowerCase())
  const cookie = (h = '') => h.split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1)
  const setCookie = (reply: FastifyReply, v: string, maxAge: number) => reply.header('set-cookie', `${COOKIE}=${v}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${o.tls ? '; Secure' : ''}`)

  app.addHook('onRequest', async (req, reply) => {
    if (!hostOk(req.headers.host)) throw denied('This address is not allowed.')   // DNS rebinding
    reply.headers({ 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', 'cross-origin-opener-policy': 'same-origin',
      'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" })
    if (req.url.startsWith('/api')) reply.header('cache-control', 'no-store')
  })
  const onError = (e: any, _req: FastifyRequest, reply: FastifyReply) => {
    if (e instanceof AppError) return reply.code(e.status).send({ error: { code: e.code, message: e.message } })
    if (e instanceof z.ZodError) { const i = e.issues[0]!; return reply.code(400).send({ error: { code: 'invalid', message: i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message } }) }
    if (e.statusCode >= 400 && e.statusCode < 500) return reply.code(e.statusCode).send({ error: { code: 'invalid', message: 'This request is not valid.' } })
    console.error(e); appendFileSync(join(o.dataDir, 'errors.log'), `${new Date().toISOString()} ${e.stack}\n`)
    return reply.code(500).send({ error: { code: 'error', message: 'Something went wrong in Watchtower. Details are in errors.log.' } })
  }
  app.setErrorHandler(onError)

  // Status --------------------------------------------------------------------
  const memoryMb = Math.round(totalmem() / 1048576), threads = cpus().length
  const status = (): ServerStatus => ({ stoppedAt: server.state === 'stopped' || server.state === 'crashed' ? server.stoppedAt : null, maxPlayers: server.info.max ?? fromCfg().max, peak: server.info.peak, version: server.info.version,
    connect: settings.value.server.address || fromCfg().local, door: settings.value.whitelist.mode, bans: mod.countActive(), flagged: bridge.flagged, slow: server.slow, host: { memoryMb, threads }, state: server.state, managed: settings.value.server.managed, canType: server.canType, pid: server.pid, startedAt: server.startedAt, bridge: bridge.up, players: bridge.online.size, name: serverName(), restartAt: schedule.restartAt, lastError: server.lastError, configured: !!settings.value.server.dir })
  const health = new ResourceHealth()
  const resources = (): ResourceInfo[] => scanResources(settings.value.server.dir).map(({ path: _p, ...r }) => { const h = health.of(r.name), on = bridge.up && bridge.resources[r.name] === 'started'; return { ...r, state: h.errors ? 'error' : on ? 'started' : 'stopped', errors: h.errors, error: h.last } })
  const players = () => [...bridge.online.values()].map(({ ids: _i, ...p }) => p)
  const hub = new Hub(app.server as any, (req) => {
    const origin = req.headers.origin, t = cookie(req.headers.cookie)
    if (!hostOk(req.headers.host) || !origin || new URL(origin).host !== req.headers.host) return null
    return () => { const a = auth.resolve(t)?.admin; return a && !a.mustChangePassword ? a : null }
  })
  hub.snapshot = (t) => {
    switch (t) {
      case 'server.status': return status()
      case 'telemetry': return server.latest && server.latest !== server.telemetry.at(-1) ? [...server.telemetry, server.latest] : server.telemetry
      case 'players': return players()
      case 'resources': return resources()
      case 'console': return server.lines
      case 'journal': return logs.search({ limit: 100 })
      case 'audit': return logs.searchAudit({ limit: 100 })
      case 'player_logs': return playerLogs
    }
    return { serverId: bridge.serverIdOf(Number(t.slice(7))) }
  }
  const run = (a: Admin, line: string) => { if (!can(a, 'console.write')) throw denied(); line = line.trim(); if (!line) throw bad('Type a command.'); if (line.length > 2000) throw bad('This command is too long.'); server.type(line); logs.audit(actorOf(a), { action: 'console.run', after: { line: maskSecrets(line) } }) }
  hub.run = run
  auth.onRevoked = (id) => hub.recheck(id)
  let statusJson = ''
  const pushStatus = () => { const s = status(), j = JSON.stringify(s); if (j !== statusJson) { statusJson = j; hub.publish('server.status', s) } }
  let lines: any[] = []
  const consoleTimer = setInterval(() => { if (lines.length) { hub.publish('console', lines); lines = [] } }, 100)
  let playersDue = false, playerLogs = 0, playerLogsDue = false   // how many player logs came in: open pages read again when it changes
  logs.on('player', () => { playerLogs++; playerLogsDue = true })
  const playerLogTimer = setInterval(() => { if (playerLogsDue) { playerLogsDue = false; hub.publish('player_logs', playerLogs) } }, 1000)
  const playerTimer = setInterval(() => { if (health.changed) { health.changed = false; hub.publish('resources', resources()) } if (playersDue) { playersDue = false; hub.publish('players', players()); pushStatus() } }, 500)
  server.on('status', () => { if (server.state === 'stopped' || server.state === 'crashed') { health.clear(); if (settings.value.server.managed && bridge.up) bridge.serverStopped() } pushStatus() })
  server.on('console', (l) => { lines.push(l); health.hear(l) }).on('telemetry', (t) => { hub.publish('telemetry', t); pushStatus() })
  bridge.on('players', () => (playersDue = true)).on('status', pushStatus).on('resources', () => hub.publish('resources', resources()))
  bridge.on('player', (id) => bridge.recount(id)).on('player', () => (playersDue = true)).on('player', (id) => hub.publish(`player:${id}`, { serverId: bridge.serverIdOf(id) }))
  logs.on('journal', (r) => hub.publish('journal', r)).on('audit', (r) => hub.publish('audit', r))
  settings.onChange.push(() => { cachedName.at = 0; pushStatus() })
  backups.onRestored = () => { hub.recheck(); bridge.lastSeen = 0; void bot.apply() }

  // API -----------------------------------------------------------------------
  type Ctx = { a: Admin; token: string; req: FastifyRequest; reply: FastifyReply; id: number; body: any; q: Record<string, string | undefined> }
  const who = (a: Admin) => ({ id: a.id, username: a.username, isMaster: a.isMaster, mustChangePassword: a.mustChangePassword, license: a.license, discordId: a.discordId, permissions: a.isMaster ? ALL_PERMISSIONS : [...a.permissions] })
  const route = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, need: Permission | 'any' | 'master', fn: (c: Ctx) => unknown) =>
    app.route({ method, url: `/api${url}`, handler: async (req, reply) => {
      const token = cookie(req.headers.cookie), s = auth.resolve(token); if (!s) throw new AppError(401, 'signed_out', 'Please sign in.')
      if (method !== 'GET') { const h = String(req.headers['x-csrf-token'] ?? ''); if (!h || !same(sha256(h), s.csrfHash)) throw new AppError(403, 'csrf', 'This page is out of date. Reload it.') }
      if (s.admin.mustChangePassword && !['/session', '/password', '/logout'].includes(url)) throw new AppError(403, 'must_change_password', 'Choose your own password first.')
      if (need === 'master' ? !s.admin.isMaster : need !== 'any' && !can(s.admin, need)) throw denied()
      const id = Number((req.params as any)?.id); if ('id' in ((req.params as any) ?? {}) && !Number.isInteger(id)) throw missing('Item')
      return (await fn({ a: s.admin, token: token!, req, reply, id, body: req.body ?? {}, q: req.query as any })) ?? { ok: true }
    } })
  const text = (max = 500) => z.string().max(max), n = (v?: string) => (v && Number.isFinite(Number(v)) ? Number(v) : undefined)

  // Sign in
  app.get('/api/state', async (req) => ({ needsSetup: auth.needsSetup(), signedIn: !!auth.resolve(cookie(req.headers.cookie)) }))
  const sameOrigin = (req: FastifyRequest) => { const org = req.headers.origin; if (org && new URL(org).host !== req.headers.host) throw denied() }
  app.post('/api/claim', async (req, reply) => { sameOrigin(req); const b = z.object({ pin: text(20), username: text(50), password: text(300) }).parse(req.body); const s = await auth.claim(b.pin, b.username, b.password); setCookie(reply, s.token, s.maxAge); return { csrf: s.csrf } })
  app.post('/api/login', async (req, reply) => { sameOrigin(req); const b = z.object({ username: text(50), password: text(300) }).parse(req.body); const s = await auth.login(b.username, b.password, req.ip); setCookie(reply, s.token, s.maxAge); return { csrf: s.csrf } })
  route('GET', '/session', 'any', ({ a, token }) => ({ admin: who(a), csrf: auth.renewCsrf(token), status: status(), warnHoldSeconds: settings.value.moderation.warnHoldSeconds }))
  route('POST', '/logout', 'any', ({ token, reply }) => { auth.logout(token); setCookie(reply, '', 0); hub.recheck() })
  route('POST', '/password', 'any', async ({ a, body, token }) => { const b = z.object({ current: text(300), next: text(300) }).parse(body); await auth.changePassword(a, b.current, b.next, token); hub.recheck(a.id) })

  // Server
  route('POST', '/server/start', 'server.control', async ({ a }) => { await server.start(); logs.audit(actorOf(a), { action: 'server.start' }) })
  route('POST', '/server/stop', 'server.control', async ({ a }) => { logs.audit(actorOf(a), { action: 'server.stop' }); await server.stop(`stopped by ${a.username}`) })
  route('POST', '/server/restart', 'server.control', async ({ a }) => { logs.audit(actorOf(a), { action: 'server.restart' }); await server.restart(`restarted by ${a.username}`) })
  route('POST', '/server/kill', 'server.control', ({ a }) => { server.kill(); logs.audit(actorOf(a), { action: 'server.kill' }) })
  route('POST', '/server/announce', 'server.announce', async ({ a, body }) => { const b = z.object({ text: text(), style: z.enum(['info', 'warning', 'urgent']).default('info') }).parse(body); await act.announce(actorOf(a), b.text, false, b.style) })
  // Maintenance lets only admins in. Turning it off goes back to the rule that was there before.
  const door = (a: Admin, mode: typeof settings.value.whitelist.mode) => { const before = settings.value.whitelist.mode; if (mode === before) return; if (before === 'approved' || before === 'discord') settings.setRaw('door_list', before); if (mode === 'admin') settings.setRaw('door_before', before); settings.patch({ whitelist: { mode } }); logs.audit(actorOf(a), { action: 'whitelist.mode', before: { mode: before }, after: { mode } }) }
  route('POST', '/server/maintenance', 'whitelist.manage', ({ a, body }) => { const { on } = z.object({ on: z.boolean() }).parse(body); if (on || settings.value.whitelist.mode === 'admin') door(a, on ? 'admin' : settings.raw('door_before') ?? 'off'); return { mode: settings.value.whitelist.mode } })
  route('POST', '/whitelist/switch', 'whitelist.manage', ({ a, body }) => { door(a, z.object({ on: z.boolean() }).parse(body).on ? settings.raw('door_list') ?? 'approved' : 'off'); return { mode: settings.value.whitelist.mode } })
  route('GET', '/diagnostics', 'server.control', async (): Promise<Diagnostics> => {
    const dir = settings.value.server.dir || o.dataDir, len = (f: string) => { try { return statSync(f).size } catch { return 0 } }, count = (t: string) => db.get(`SELECT count(*) n FROM ${t}`)!.n as number, list = backups.list(), on = server.state === 'running', game = fromCfg().port, base = server.databasePort
    let disk: Diagnostics['disk'] = null; try { const s = statfsSync(dir); disk = { path: /^[a-z]:/i.exec(dir)?.[0]?.toUpperCase() ?? dir, free: s.bavail * s.bsize, total: s.blocks * s.bsize } } catch { /* not available */ }
    const [gameOpen, baseOpen] = await Promise.all([portOpen(game), base ? portOpen(base) : false]), ports: Port[] = [
      { port: game, label: 'Game server', ok: on ? gameOpen : !gameOpen, text: on ? (gameOpen ? 'Answering' : 'Not answering') : gameOpen ? 'Used by another program' : 'Free to use' },
      ...(base ? [{ port: base, label: 'Database', ok: baseOpen || !on, text: baseOpen ? 'Answering' : on ? 'Not answering' : 'Off, starts with the server' }] : []), { port, label: 'Watchtower', ok: true, text: o.host === '127.0.0.1' ? 'Open on this PC only' : 'Open to the network' }]
    return { disk, ports, database: { size: len(db.file) + len(`${db.file}-wal`), players: count('players'), journal: count('journal_logs'), audit: count('audit_logs') },
      backups: { count: list.length, size: list.reduce((n, b) => n + b.size_bytes, 0), lastAt: list[0]?.created_at ?? null, lastSize: list[0]?.size_bytes ?? null },
      versions: { watchtower: VERSION, node: process.versions.node, sixm: server.info.version, resource: bridge.version, system: `${osType() === 'Windows_NT' ? 'Windows' : osType()} ${release()}` },
      host: { cpu: cpus()[0]?.model.trim() ?? '', threads, memoryMb, upSeconds: uptime() }, self: { memoryMb: process.memoryUsage.rss() / 1048576, upSeconds: process.uptime() } }
  })
  route('GET', '/capabilities', 'any', () => ({ connected: bridge.up, version: bridge.version, caps: bridge.caps }))

  // Players
  route('GET', '/players', 'players.view', ({ q }) => { const m = bridge.onlineMap(), on = new Map([...m].map(([s, p]) => [p, s])), r = mod.searchPlayers({ text: q.text, filter: q.filter, sort: q.sort, dir: q.dir, page: Number(q.page) || 1 }, m); return { ...r, rows: r.rows.map((p) => ({ ...p, serverId: on.get(p.id) ?? null })) } })
  route('GET', '/players/:id', 'players.view', ({ id, a }) => { const d = mod.dossier(id), sid = bridge.serverIdOf(d.player.id), { ids: _i, ...on } = (sid !== null && bridge.online.get(sid)) || ({} as any); return { ...d, online: sid === null ? null : on, journal: can(a, 'logs.view') ? logs.search({ player: d.player.id, limit: 100 }) : null } })
  route('POST', '/players/:id/message', 'players.message', ({ a, id, body }) => act.message(a, 'web', id, z.object({ text: text() }).parse(body).text))
  route('POST', '/players/:id/kick', 'players.kick', ({ a, id, body }) => act.kick(a, 'web', id, z.object({ reason: text() }).parse(body).reason))
  route('POST', '/players/:id/heal', 'players.heal', ({ a, id }) => act.simple(a, id, 'heal'))
  route('POST', '/players/:id/freeze', 'players.freeze', ({ a, id, body }) => act.simple(a, id, 'freeze', z.object({ on: z.boolean() }).parse(body).on))
  route('POST', '/players/:id/warn', 'warns.create', ({ a, id, body }) => act.warn(a, 'web', id, z.object({ reason: z.string() }).parse(body).reason))
  route('POST', '/players/:id/notes', 'notes.write', ({ a, id, body }) => { const b = z.object({ body: text(5000), pinned: z.boolean().optional() }).parse(body); mod.addNote(actorOf(a), id, b.body, b.pinned); bridge.emit('player', id) })
  route('POST', '/players/:id/whitelist', 'whitelist.manage', ({ a, id, body }) => { mod.whitelistToggle(actorOf(a), id, z.object({ on: z.boolean() }).parse(body).on); bridge.emit('player', id) })
  route('POST', '/players/:id/merge', 'players.merge', ({ a, id, body }) => { const from = z.object({ from: z.number().int() }).parse(body).from; if (bridge.serverIdOf(from) !== null) throw conflict('The player to merge must be offline.'); return mod.merge(actorOf(a), from, id) })
  route('POST', '/players/kick-all', 'players.kick', ({ a, body }) => act.kickAll(a, z.object({ reason: text() }).parse(body).reason))
  route('POST', '/players/bulk', 'players.view', ({ a, body }) => {
    const b = z.object({ action: z.enum(['message', 'warn', 'kick', 'ban', 'whitelist', 'unwhitelist']), ids: z.array(z.number().int()).min(1).max(200), text: text().default(''), durationSeconds: z.number().int().nullable().optional() }).parse(body)
    const need = ({ message: 'players.message', warn: 'warns.create', kick: 'players.kick', ban: 'bans.create', whitelist: 'whitelist.manage', unwhitelist: 'whitelist.manage' } as const)[b.action]; if (!can(a, need)) throw denied()
    if (b.action === 'ban' && b.durationSeconds === undefined) throw bad('Choose how long the ban lasts.')
    return act.many(a, b.ids, (id) => { switch (b.action) {
      case 'message': return act.message(a, 'web', id, b.text)
      case 'warn': return act.warn(a, 'web', id, b.text)
      case 'kick': return act.kick(a, 'web', id, b.text)
      case 'ban': return act.ban(a, 'web', { playerId: id, reason: b.text, durationSeconds: b.durationSeconds! })
      default: mod.whitelistToggle(actorOf(a), id, b.action === 'whitelist'); bridge.emit('player', id)
    } })
  })
  route('PATCH', '/notes/:id', 'notes.write', ({ a, id, body }) => { bridge.emit('player', mod.editNote(actorOf(a), id, can(a, 'notes.delete_others'), z.object({ body: text(5000).optional(), pinned: z.boolean().optional() }).parse(body))) })
  route('DELETE', '/notes/:id', 'notes.write', ({ a, id }) => { bridge.emit('player', mod.editNote(actorOf(a), id, can(a, 'notes.delete_others'), { deleted: true })) })
  route('POST', '/warns/:id/revoke', 'warns.revoke', ({ a, id }) => { bridge.emit('player', mod.revokeWarn(actorOf(a), id)) })

  // Bans
  route('GET', '/bans', 'players.view', ({ q }) => mod.listBans({ text: q.text, status: q.status, length: q.length, author: q.author ? n(q.author) : undefined, sort: q.sort, dir: q.dir, page: Number(q.page) || 1 }))
  route('POST', '/bans/revoke', 'bans.revoke', ({ a, body }) => { const b = z.object({ ids: z.array(z.number().int()).min(1).max(200), reason: text() }).parse(body), failed: { id: number; name: string; error: string }[] = []; let done = 0; for (const id of new Set(b.ids)) try { act.revoke(a, 'web', id, b.reason); done++ } catch (e) { if (!(e instanceof AppError)) throw e; failed.push({ id, name: `Ban ${id}`, error: e.message }) } return { done, failed } })
  route('POST', '/bans', 'bans.create', ({ a, body }) => act.ban(a, 'web', z.object({ playerId: z.number().int().optional(), identifiers: z.array(text(200)).max(20).optional(), reason: z.string(), durationSeconds: z.number().int().nullable(), note: text(2000).optional(), evidence: z.array(z.object({ url: text(1000).optional(), note: text(2000).optional() })).max(10).optional() }).parse(body)))
  route('POST', '/bans/:id/revoke', 'bans.revoke', ({ a, id, body }) => act.revoke(a, 'web', id, z.object({ reason: text() }).parse(body).reason))
  route('POST', '/bans/:id/evidence', 'bans.create', ({ a, id, body }) => { mod.banById(id); mod.addEvidence(actorOf(a), id, z.object({ url: text(1000).optional(), note: text(2000).optional() }).parse(body)) })
  route('GET', '/templates', 'players.view', () => mod.templates())
  route('PUT', '/templates', 'settings.manage', ({ a, body }) => mod.saveTemplates(actorOf(a), z.array(z.object({ label: z.string().trim().min(1).max(60), reason: z.string().trim().min(1).max(500), durationSeconds: z.number().int().min(60).nullable() })).max(50).parse(body)))

  // Whitelist
  route('GET', '/whitelist', 'whitelist.manage', () => ({ mode: settings.value.whitelist.mode, botOnline: bot.state === 'online', ...mod.whitelist() }))
  route('PUT', '/whitelist/mode', 'whitelist.manage', ({ a, body }) => { const { mode } = z.object({ mode: SettingsSchema.shape.whitelist.unwrap().shape.mode.unwrap() }).parse(body); door(a, mode) })
  route('POST', '/whitelist', 'whitelist.manage', ({ a, body }) => mod.whitelistAdd(actorOf(a), z.object({ identifier: text(200) }).parse(body).identifier.trim()))
  route('DELETE', '/whitelist/:id', 'whitelist.manage', ({ a, id }) => mod.whitelistRemove(actorOf(a), id))
  route('POST', '/whitelist/requests/:id', 'whitelist.manage', ({ a, id, body }) => mod.decideRequest(actorOf(a), id, z.object({ approve: z.boolean() }).parse(body).approve))

  // Resources
  route('GET', '/resources', 'resources.control', () => resources())
  route('POST', '/resources', 'resources.control', ({ a, body }) => {
    const Name = z.string().regex(/^[\w.-]{1,80}$/), b = z.object({ action: z.enum(['start', 'stop', 'restart', 'refresh']), name: Name.optional(), names: z.array(Name).max(200).optional() }).parse(body)
    if (b.action === 'refresh') { server.type('refresh'); return void logs.audit(actorOf(a), { action: 'resource.refresh' }) }
    const known = new Set(resources().map((r) => r.name)), names = [...new Set(b.names ?? (b.name ? [b.name] : []))]; if (!names.length || names.some((x) => !known.has(x))) throw missing('Resource')
    if (b.action === 'stop' && names.includes('watchtower')) throw bad('Watchtower needs its own resource. Restart it instead.')
    for (const x of names) { server.type(`${b.action === 'start' ? 'ensure' : b.action} ${x}`); logs.audit(actorOf(a), { action: `resource.${b.action}`, targetType: 'resource', targetId: x, targetName: x }) }
  })

  // Config
  route('GET', '/config', 'config.view', () => cfg.list())
  route('GET', '/config/:name', 'config.view', ({ a, req }) => { const f = cfg.read((req.params as any).name), edit = can(a, 'config.write'), t = edit ? f.text : maskSecrets(f.text); return { ...f, text: t, version: sha256(f.text), editable: edit, problems: edit ? validate(f.name, t, new Set(scanResources(settings.value.server.dir).map((r) => r.name))) : [] } })
  route('POST', '/config/:name/check', 'config.write', ({ req, body }) => { const n = (req.params as any).name, t = z.object({ text: text(1 << 20) }).parse(body).text; return { problems: validate(n, t, new Set(scanResources(settings.value.server.dir).map((r) => r.name))), diff: diffLines(cfg.read(n).text, t) } })
  route('PUT', '/config/:name', 'config.write', ({ a, req, body }) => {
    const n = (req.params as any).name, b = z.object({ text: text(1 << 20), version: z.string() }).parse(body), old = cfg.read(n)
    if (sha256(old.text) !== b.version) throw conflict('This file changed since you opened it. Reload it to see the new version.')
    const errors = validate(n, b.text, null).filter((p) => p.level === 'error'); if (errors.length) throw bad(`Line ${errors[0]!.line}: ${errors[0]!.message}`)
    backups.create(actorOf(a), 'pre_save', false); cfg.write(n, b.text)
    const changed = diffLines(maskSecrets(old.text), maskSecrets(b.text)).filter((d) => d.kind !== 'same').slice(0, 100)
    logs.audit(actorOf(a), { action: 'config.save', targetType: 'config', targetId: n, targetName: n, after: { changes: changed.map((d) => `${d.kind === 'add' ? '+' : '-'} ${d.text}`) } })
    cachedName.at = 0; return { version: sha256(cfg.read(n).text) }
  })

  // Schedules
  const Sched = z.object({ timeOfDay: text(5), days: z.array(z.string()), warnMinutes: z.array(z.number().int()).max(20), preCommands: z.array(text(500)).max(20), enabled: z.boolean() })
  const mayType = (a: Admin, c: string[]) => { if (c.some((x) => x.trim()) && !can(a, 'console.write')) throw denied('Commands before a restart need the permission to run console commands.') }
  route('GET', '/schedules', 'server.schedule', () => schedule.list())
  route('POST', '/schedules', 'server.schedule', ({ a, body }) => { const s = Sched.parse(body); mayType(a, s.preCommands); return { id: schedule.save(actorOf(a), null, s) } })
  route('PUT', '/schedules/:id', 'server.schedule', ({ a, id, body }) => { const s = Sched.parse(body); mayType(a, s.preCommands); schedule.save(actorOf(a), id, s) })
  route('DELETE', '/schedules/:id', 'server.schedule', ({ a, id }) => schedule.remove(actorOf(a), id))
  route('POST', '/schedules/:id/skip', 'server.schedule', ({ a, id, body }) => schedule.skip(actorOf(a), id, z.object({ skip: z.boolean() }).parse(body).skip))
  route('POST', '/restart-in', 'server.schedule', ({ a, body }) => schedule.restartIn(actorOf(a), z.object({ minutes: z.number().nullable() }).parse(body).minutes))

  // Logs
  route('GET', '/journal', 'logs.view', ({ q }) => logs.search({ category: q.category, severity: q.severity, player: n(q.player), text: q.text, before: n(q.before), from: n(q.from), to: n(q.to), limit: n(q.limit) }))
  const whole = z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional()
  const PlayerLogQuery = z.object({ player: whole, citizenId: text(64).optional(), category: text(200).optional(), resource: text(64).optional(), text: text(200).optional(), near: z.string().regex(/^-?\d{1,6}(\.\d{1,3})?,-?\d{1,6}(\.\d{1,3})?,\d{1,5}$/, 'Use x,y,radius.').transform((v) => { const [x, y, radius] = v.split(',').map(Number) as [number, number, number]; return { x, y, radius } }).optional(), from: whole, to: whole, sort: z.enum(['time', 'category', 'player', 'character', 'script']).optional(), dir: z.enum(['asc', 'desc']).optional(), page: z.coerce.number().int().min(1).max(1_000_000).default(1), limit: z.coerce.number().int().min(1).max(5000).default(100) })
  const given = (q: Record<string, unknown>) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== ''))
  route('GET', '/player-logs', 'logs.view', ({ q }) => logs.searchPlayer(PlayerLogQuery.parse(given(q))))
  route('GET', '/player-logs/facets', 'logs.view', ({ q }) => logs.playerFacets(PlayerLogQuery.pick({ player: true, from: true, to: true }).parse(given(q))))
  route('GET', '/audit', 'logs.view', ({ q }) => logs.searchAudit({ admin: n(q.admin), action: q.action, text: q.text, origin: q.origin, outcome: q.outcome, from: n(q.from), before: n(q.before), limit: n(q.limit) }))
  route('GET', '/audit/verify', 'logs.view', () => logs.verifyAudit())

  // Discord
  route('GET', '/discord', 'logs.discord', () => ({ webhooks: webhooks.list(), bot: { state: bot.state, error: bot.error, hasToken: bot.hasToken }, settings: settings.value.discord }))
  const category = (req: FastifyRequest) => { const c = (req.params as any).category; if (!Object.hasOwn(WEBHOOK_CATEGORIES, c)) throw missing('Category'); return c as WebhookCategory }
  route('PUT', '/discord/webhooks/:category', 'logs.discord', ({ a, req, body }) => webhooks.save(actorOf(a), category(req), z.object({ url: text(500).nullable().optional(), enabled: z.boolean().optional() }).parse(body)))
  route('POST', '/discord/webhooks/:category/test', 'logs.discord', ({ req }) => webhooks.test(category(req)))
  route('PUT', '/discord/bot', 'logs.discord', async ({ a, body }) => {
    const b = z.object({ token: text(200).nullable().optional(), settings: SettingsSchema.shape.discord.unwrap().partial() }).parse(body)
    if (b.token !== undefined) bot.setToken(b.token); settings.patch({ discord: b.settings })
    logs.audit(actorOf(a), { action: 'discord.bot', after: { ...b.settings, token: b.token === undefined ? undefined : b.token ? 'changed' : 'removed' } }); await bot.apply()
  })

  // Backups. The database holds password hashes, so its file needs more than backups.manage.
  route('GET', '/backups', 'backups.manage', () => backups.list())
  route('POST', '/backups', 'backups.manage', ({ a }) => ({ id: backups.create(actorOf(a), 'manual') }))
  route('DELETE', '/backups/:id', 'backups.manage', ({ a, id }) => backups.remove(actorOf(a), id))
  route('GET', '/backups/:id/file', 'master', ({ a, id, reply }) => { const f = backups.file(id); logs.audit(actorOf(a), { action: 'backup.download', targetType: 'backup', targetId: f.file_name }); reply.header('content-disposition', `attachment; filename="${f.file_name}"`).type('application/zip'); return readFileSync(f.path) })
  route('POST', '/backups/:id/restore', 'backups.manage', ({ a, id, body }) => { const b = z.object({ config: z.boolean(), database: z.boolean() }).parse(body); if (b.database && !a.isMaster) throw denied('Only the master admin can restore the database.'); if (b.config && !can(a, 'config.write')) throw denied('Restoring config files needs the permission to edit them.'); backups.restore(actorOf(a), id, b); cachedName.at = 0 })

  // Admins
  const Person = z.object({ license: z.string().regex(/^(license:\S{5,100})?$/, 'A license looks like license:abc…').nullable().optional(), discordId: z.string().regex(/^(\d{15,20})?$/, 'A Discord user ID is 15 to 20 digits.').nullable().optional(), permissions: z.array(z.enum(ALL_PERMISSIONS as [Permission, ...Permission[]])).optional() })
  route('GET', '/admins', 'admins.manage', () => auth.list().filter((a) => !/ \(removed \d+\)$/.test(a.username)).map((a) => ({ ...who(a), disabled: a.disabled })))
  route('POST', '/admins', 'admins.manage', async ({ a, body }) => { const b = Person.extend({ username: text(50), password: text(300) }).parse(body); return who(await auth.create(a, { ...b, permissions: b.permissions ?? [] })) })
  route('PATCH', '/admins/:id', 'any', async ({ a, id, body }) => { if (a.id !== id && !can(a, 'admins.manage')) throw denied(); const r = await auth.update(a, id, Person.extend({ disabled: z.boolean().optional(), password: text(300).optional() }).parse(body)); hub.recheck(id); return who(r) })
  route('DELETE', '/admins/:id', 'admins.manage', ({ a, id }) => auth.remove(a, id))

  // Updates: only the master admin, because an update replaces the program
  const updateStatus = () => ({ ...updates.status, resource: bridge.up && bridge.version && bridge.version !== VERSION ? bridge.version : null })
  route('GET', '/updates', 'master', updateStatus)
  route('POST', '/updates/check', 'master', async () => { await updates.check(); return updateStatus() })
  route('POST', '/updates/install', 'master', ({ a }) => { const to = updates.status.latest; void updates.install(); logs.audit(actorOf(a), { action: 'update.install', before: { version: VERSION }, after: { version: to } }); return updateStatus() })
  /** After an update the server folder still has the old resource. The server reads the new one at its next start. */
  const refreshResource = () => { const dir = settings.value.server.dir, f = join(dir, 'resources', '[watchtower]', 'watchtower', 'fxmanifest.lua'); if (!dir || !existsSync(f) || !existsSync(join(resourceSource, 'fxmanifest.lua'))) return; if (/^version '([^']*)'/m.exec(readFileSync(f, 'utf8'))?.[1] !== VERSION) installResource(dir) }

  // Settings and setup
  route('GET', '/settings', 'settings.manage', () => settings.value)
  route('PATCH', '/settings', 'settings.manage', ({ a, body }) => {
    const s = SettingsSchema.shape, b = z.object({ server: s.server.unwrap().pick({ managed: true, address: true, autoStart: true, autoRestart: true, startDatabase: true }).partial().optional(), moderation: s.moderation.unwrap().partial().optional(), logs: s.logs.unwrap().partial().optional(), backups: s.backups.unwrap().partial().optional(), updates: s.updates.unwrap().partial().optional() }).strict().parse(body)
    // partial() keeps defaults out only for keys that are absent
    const only = Object.fromEntries(Object.entries(b).map(([k, v]) => [k, Object.fromEntries(Object.entries(v as object).filter(([x]) => x in (body[k] ?? {})))]))
    if (only.server && 'managed' in only.server && server.state !== 'stopped' && server.state !== 'crashed') throw conflict('Stop the server before changing who starts it.')
    const before = settings.value, after = settings.patch(only as any)
    logs.audit(actorOf(a), { action: 'settings.save', before: Object.fromEntries(Object.keys(only).map((k) => [k, (before as any)[k]])), after: only }); return after
  })
  const setupPlan = () => {
    const out = [], had = (() => { try { return cfg.read('config.cfg').text } catch { return '' } })(), start = cfg.read('server.cfg').text
    let c = had; for (const [k, v] of GAME_SETTINGS) c = withConvar(c, k, v)
    const line = 'ensure watchtower', has = start.split('\n').some((l) => { const t = tokenize(l).tokens; return t[0]?.text === 'ensure' && t[1]?.text === 'watchtower' })
    const chat = start.split('\n').findIndex((l) => /^\s*ensure\s+chat\b/.test(l)), sl = start.split('\n')
    if (!has) sl.splice(chat >= 0 ? chat + 1 : sl.length, 0, '', '# Watchtower: bans, logs and the in-game admin menu.', 'exec watchtower-secrets.cfg', line)
    out.push({ name: 'server.cfg', before: start, after: sl.join('\n') }, { name: 'config.cfg', before: had, after: c })
    return out.filter((f) => f.before !== f.after)
  }
  route('GET', '/setup', 'master', () => ({ servers: findServers(), package: findPackage([settings.value.server.exe])?.split(/[\\/]/).at(-1) ?? null, recipes: builtinRecipes().map((r) => ({ ...r, steps: r.steps.map(describeStep) })), current: settings.value.server, suggested: join(process.env.USERPROFILE ?? process.env.HOME ?? '', 'watchtower-servers') }))
  route('POST', '/setup/existing', 'master', ({ a, body }) => { if (server.state !== 'stopped' && server.state !== 'crashed') throw conflict('Stop the current server first.'); const f = checkServer(z.object({ path: text(500) }).parse(body).path); settings.patch({ server: f }); logs.audit(actorOf(a), { action: 'setup.server', after: f }); return f })
  route('GET', '/setup/plan', 'master', () => ({ resource: existsSync(join(settings.value.server.dir, 'resources', '[watchtower]', 'watchtower', 'fxmanifest.lua')), available: existsSync(join(resourceSource, 'fxmanifest.lua')), settings: GAME_SETTINGS.map(([name, value, why]) => ({ name, value, why })), files: setupPlan().map((f) => ({ name: f.name, diff: diffLines(maskSecrets(f.before), maskSecrets(f.after)) })) }))
  const install = (files: string[], resource = true) => {
    const done: string[] = []
    if (resource) { installResource(settings.value.server.dir); done.push('resource') }
    if (resource || files.includes('server.cfg')) writeSecrets()
    for (const f of setupPlan()) if (files.includes(f.name)) { cfg.write(f.name, f.after); done.push(f.name) }
    return done
  }
  route('POST', '/setup/install', 'master', ({ a, body }) => {
    const b = z.object({ resource: z.boolean(), files: z.array(z.enum(['server.cfg', 'config.cfg'])) }).parse(body)
    if (b.files.length) backups.create(actorOf(a), 'pre_save', false)
    const done = install(b.files, b.resource)
    logs.audit(actorOf(a), { action: 'setup.install', after: { done } }); return { done }
  })
  let job: { state: 'idle' | 'running' | 'done' | 'failed'; done: number; total: number; text: string } = { state: 'idle', done: 0, total: 0, text: '' }
  const Pick = z.object({ builtin: text(50).optional(), text: text(300_000).optional(), url: text(1000).optional() })
  const pick = async (b: z.infer<typeof Pick>): Promise<Recipe> => { if (b.builtin) { const r = builtinRecipes().find((x) => x.id === b.builtin); if (!r) throw missing('Recipe'); return r } if (b.text) return parseRecipe(b.text); if (b.url) return recipeFromUrl(b.url); throw bad('Choose a recipe.') }
  route('POST', '/setup/recipe', 'master', async ({ body }) => { const r = await pick(Pick.parse(body)); return { name: r.name, description: r.description, author: r.author, inputs: r.inputs, steps: r.steps.map(describeStep), text: JSON.stringify(r) } })
  route('POST', '/setup/deploy', 'master', async ({ a, body }) => {
    const b = Pick.omit({ url: true }).extend({ folder: text(500), vars: z.record(z.string(), text(500)) }).parse(body)   // a web recipe comes back as the text that was shown
    if (job.state === 'running') throw conflict('A server is already being built.')
    if (server.state !== 'stopped' && server.state !== 'crashed') throw conflict('Stop the current server first.')
    const r = await pick(b); job = { state: 'running', done: 0, total: r.steps.length, text: 'Starting' }
    logs.audit(actorOf(a), { action: 'setup.deploy', targetName: r.name, after: { folder: b.folder } })
    deploy(r, b.folder, b.vars, [settings.value.server.exe], (done, total, t) => (job = { state: 'running', done, total, text: t }))
      .then((f) => { settings.patch({ server: f }); job = { state: 'done', done: r.steps.length, total: r.steps.length, text: 'The server is ready.' } })
      .catch((e) => { job = { ...job, state: 'failed', text: e instanceof AppError ? e.message : 'The build failed. Details are in the Watchtower window.' }; if (!(e instanceof AppError)) console.error(e) })
  })
  route('GET', '/setup/job', 'master', () => job)

  app.register(async (b) => bridge.routes(b), { prefix: '/bridge/v1' })
  const inner = o.tls ? Fastify({ logger: false, bodyLimit: 2 << 20 }) : null
  if (inner) { inner.setErrorHandler(onError); inner.register(async (b) => bridge.routes(b), { prefix: '/bridge/v1' }) }
  if (existsSync(WEB)) {
    app.register(fastifyStatic, { root: WEB, maxAge: '1y', immutable: true, setHeaders: (r, p) => { if (!/[\\/]assets[\\/]/.test(p)) (r as any).header('cache-control', 'no-cache') }   /* only the files in assets change their name with their content */ })
    app.setNotFoundHandler((req, reply) => { if (req.method !== 'GET' || /^\/(api|bridge|assets)\b/.test(req.url)) return reply.code(404).send({ error: { code: 'not_found', message: 'Not found.' } }); return reply.header('cache-control', 'no-cache').sendFile('index.html') })
  } else app.get('/', async (_r, reply) => reply.type('text/plain').send('The panel is not built yet. Run: npm run build'))

  return {
    app, db, auth, mod, logs, server, bridge, act, schedule, backups, settings, webhooks, bot, cfg, hub, bridgeToken, install, updates,
    async listen() { await app.listen({ host: o.host, port: o.port }); port = (app.server.address() as any).port; if (inner) { await inner.listen({ host: '127.0.0.1', port: o.port ? o.port + 1 : 0 }); innerPort = (inner.server.address() as any).port } if (settings.value.server.dir && existsSync(secretsFile())) try { writeSecrets() } catch { /* read-only folder */ } try { refreshResource() } catch (e) { console.error('The resource in the server folder could not be updated:', e) } await server.init(); schedule.start(); updates.start(); webhooks.start(); void bot.apply(); return `${scheme}://${o.host === '::1' ? '[::1]' : o.host}:${port}` },
    async close() { updates.close(); clearInterval(consoleTimer); clearInterval(playerTimer); clearInterval(playerLogTimer); schedule.close(); webhooks.close(); bridge.close(); server.close(); hub.close(); await bot.close(); await app.close(); await inner?.close(); db.close() },
  }
}
