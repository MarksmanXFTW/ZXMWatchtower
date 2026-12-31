// Watchtower by marksmanx
// Shared by the daemon, the web panel and the in-game menu. Erasable TypeScript only.

export const PERMISSIONS = {
  'console.view': ['Console', 'Read the live console'],
  'console.write': ['Console', 'Run console commands (full control of the server)'],
  'server.control': ['Server', 'Start, stop, restart and kill'],
  'server.schedule': ['Server', 'Manage scheduled restarts'],
  'server.announce': ['Server', 'Send announcements'],
  'players.view': ['Players', 'See players and their history'],
  'players.message': ['Players', 'Send direct messages'],
  'players.kick': ['Players', 'Kick'],
  'players.heal': ['Players', 'Heal and revive'],
  'players.freeze': ['Players', 'Freeze'],
  'players.teleport': ['Players', 'Go to and bring'],
  'players.spectate': ['Players', 'Spectate'],
  'players.troll': ['Players', 'Troll actions'],
  'players.merge': ['Players', 'Merge two player records'],
  'bans.create': ['Bans', 'Temporary bans'],
  'bans.permanent': ['Bans', 'Permanent bans'],
  'bans.revoke': ['Bans', 'Revoke bans'],
  'warns.create': ['Warnings', 'Warn'],
  'warns.revoke': ['Warnings', 'Revoke warnings'],
  'notes.write': ['Notes', 'Write and edit own notes'],
  'notes.delete_others': ['Notes', 'Edit and delete notes of others'],
  'whitelist.manage': ['Whitelist', 'Manage the whitelist'],
  'resources.control': ['Resources', 'Start, stop and restart resources'],
  'config.view': ['Config', 'Read the config files (secrets hidden)'],
  'config.write': ['Config', 'Edit the config files (full control of the server)'],
  'menu.open': ['In-game menu', 'Open the menu'],
  'menu.self': ['In-game menu', 'Self tools: NoClip, god mode, teleport'],
  'menu.vehicles': ['In-game menu', 'Vehicle tools'],
  'menu.world': ['In-game menu', 'World tools: time, weather, clear area'],
  'logs.view': ['Logs', 'Read the journal and the audit log'],
  'logs.discord': ['Logs', 'Manage Discord webhooks and bot'],
  'backups.manage': ['System', 'Create and restore backups'],
  'settings.manage': ['System', 'Change Watchtower settings'],
  'admins.manage': ['System', 'Manage admins'],
} as const satisfies Record<string, readonly [group: string, label: string]>
export type Permission = keyof typeof PERMISSIONS
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[]

export type JournalCategory = 'connection' | 'chat' | 'death' | 'explosion' | 'anticheat' | 'resource' | 'server' | 'moderation'
export type Severity = 'info' | 'warn' | 'danger'
export const JOURNAL_CATEGORIES: Record<JournalCategory, string> = {
  connection: 'Connections', chat: 'Chat', death: 'Deaths', explosion: 'Explosions',
  anticheat: 'Anti-cheat', resource: 'Resources', server: 'Server', moderation: 'Moderation',
}

export const WEBHOOK_CATEGORIES = {
  bans: 'Bans', warns_kicks: 'Warnings and kicks', admin_actions: 'Admin actions', joins_leaves: 'Joins and leaves',
  deaths: 'Kills and deaths', chat: 'Chat', security: 'Anti-cheat and security', server_status: 'Server status and crashes',
} as const
export type WebhookCategory = keyof typeof WEBHOOK_CATEGORIES

// In-game actions. The Lua resource asks the daemon before running any of them.
// self: acts on the admin. player: needs a target. moderation: the daemon does the work itself.
export const GAME_ACTIONS = {
  'self.noclip': { perm: 'menu.self' }, 'self.god': { perm: 'menu.self' }, 'self.invisible': { perm: 'menu.self' },
  'self.superjump': { perm: 'menu.self' }, 'self.heal': { perm: 'menu.self' }, 'self.names': { perm: 'menu.self' },
  'self.bucket': { perm: 'menu.self' },
  'tp.waypoint': { perm: 'menu.self' }, 'tp.coords': { perm: 'menu.self' }, 'tp.back': { perm: 'menu.self' },
  'vehicle.spawn': { perm: 'menu.vehicles' }, 'vehicle.repair': { perm: 'menu.vehicles' }, 'vehicle.delete': { perm: 'menu.vehicles' },
  'vehicle.flip': { perm: 'menu.vehicles' }, 'vehicle.boost': { perm: 'menu.vehicles' }, 'vehicle.refuel': { perm: 'menu.vehicles' },
  'world.clear': { perm: 'menu.world' }, 'world.time': { perm: 'menu.world' }, 'world.freeze_time': { perm: 'menu.world' },
  'world.weather': { perm: 'menu.world' },
  'all.heal': { perm: 'players.heal' }, 'all.announce': { perm: 'server.announce', moderation: true },
  'player.goto': { perm: 'players.teleport', target: true }, 'player.bring': { perm: 'players.teleport', target: true },
  'player.spectate': { perm: 'players.spectate', target: true }, 'player.freeze': { perm: 'players.freeze', target: true },
  'player.heal': { perm: 'players.heal', target: true },
  'player.drunk': { perm: 'players.troll', target: true }, 'player.fire': { perm: 'players.troll', target: true },
  'player.attack': { perm: 'players.troll', target: true },
  'player.message': { perm: 'players.message', target: true, moderation: true },
  'player.kick': { perm: 'players.kick', target: true, moderation: true },
  'player.warn': { perm: 'warns.create', target: true, moderation: true },
  'player.ban': { perm: 'bans.create', target: true, moderation: true },
} as const satisfies Record<string, { perm: Permission; target?: true; moderation?: true }>
export type GameAction = keyof typeof GAME_ACTIONS

export type CapState = 'ready' | 'setting_off' | 'missing' | 'failed'
export interface Capability { state: CapState; setting?: string; note?: string }

export type OrderType = 'announce' | 'message' | 'warn' | 'kick' | 'heal' | 'freeze' | 'ban.add' | 'ban.remove'
export interface Order { id: string; type: OrderType; data: Record<string, unknown>; expiresAt: number }
export interface OrderResult { id: string; ok: boolean; error?: string }

export const ANNOUNCE_STYLES = { info: 'Info', warning: 'Warning', urgent: 'Urgent' } as const
export type AnnounceStyle = keyof typeof ANNOUNCE_STYLES
export type Door = 'off' | 'admin' | 'approved' | 'discord'

export type ServerState = 'stopped' | 'starting' | 'running' | 'stopping' | 'crashed'
export interface ServerStatus {
  state: ServerState; managed: boolean; canType: boolean; pid: number | null; startedAt: number | null
  bridge: boolean; players: number; name: string; restartAt: number | null; lastError: string | null; configured: boolean
  stoppedAt: number | null
  /** What the server itself says at /6m/info. Null until it has been seen once. */
  maxPlayers: number | null; peak: number | null; version: string
  /** The address players use, and who may use it. 'admin' is maintenance. */
  connect: string; door: Door
  bans: number; flagged: number
  /** Moments in the last hour when scripts stood still for 50 ms or more. Null: not measured. */
  slow: number | null
  host: { memoryMb: number; threads: number }
}
export interface OnlinePlayer {
  serverId: number; playerId: number; name: string; ping: number; bucket: number
  x: number; y: number; z: number; alive: boolean; frozen: boolean; joinedAt: number
  warns: number; bans: number
}
export interface ConsoleLine { seq: number; at: number; level: 'info' | 'warn' | 'error'; source: string; text: string }
export interface TelemetryPoint { at: number; cpu: number | null; memory: number | null; delay: number | null; worst: number | null; players: number; hostCpu: number | null; hostMemory: number | null }
export interface ResourceInfo { name: string; group: string; state: 'started' | 'stopped' | 'error'; description: string; version: string; errors: number; error: string | null }

export interface Port { port: number; label: string; ok: boolean; text: string }
export interface Diagnostics {
  disk: { path: string; free: number; total: number } | null
  database: { size: number; players: number; journal: number; audit: number }
  backups: { count: number; size: number; lastAt: number | null; lastSize: number | null }
  versions: { watchtower: string; node: string; sixm: string; resource: string; system: string }
  host: { cpu: string; threads: number; memoryMb: number; upSeconds: number }
  self: { memoryMb: number; upSeconds: number }
  ports: Port[]
}

export interface UpdateStatus {
  current: string; latest: string | null; available: boolean; repo: string; url: string; notes: string
  checkedAt: number | null; error: string | null
  blocked: string | null                                                  // why it cannot be installed from the panel
  step: 'idle' | 'download' | 'prepare' | 'restart' | 'failed'
  resource?: string | null                                                // the older resource that the game server still runs
}

export type Topic = 'server.status' | 'telemetry' | 'players' | 'resources' | 'console' | 'journal' | 'audit' | 'player_logs' | `player:${number}`
export type ClientMsg = { t: 'sub' | 'unsub'; topic: Topic } | { t: 'cmd'; id: string; name: 'console.run'; data: { line: string } }
export type ServerMsg =
  | { t: 'snapshot' | 'delta'; topic: Topic; seq: number; data: unknown }
  | { t: 'result'; id: string; ok: boolean; error?: { code: string; message: string } }
  | { t: 'denied'; topic: Topic }

export function topicPermission(topic: string): Permission | null | undefined {
  switch (topic) {
    case 'server.status': case 'telemetry': return null
    case 'players': return 'players.view'
    case 'resources': return 'resources.control'
    case 'console': return 'console.view'
    case 'journal': case 'audit': case 'player_logs': return 'logs.view'
  }
  return /^player:\d+$/.test(topic) ? 'players.view' : undefined
}

const UNITS: [number, string][] = [[604800, 'week'], [86400, 'day'], [3600, 'hour'], [60, 'minute']]
/** Two largest units: "2 days 4 hours". */
export function formatDuration(seconds: number): string {
  if (seconds < 60) return 'less than a minute'
  const parts: string[] = []
  for (const [size, name] of UNITS) {
    const n = Math.floor(seconds / size)
    if (n > 0) { parts.push(`${n} ${name}${n > 1 ? 's' : ''}`); seconds -= n * size }
    if (parts.length === 2) break
  }
  return parts.join(' ')
}

/** Line diff. Returns every line with its state; common ends are skipped first, so config files stay cheap. */
export function diffLines(before: string, after: string): { kind: 'same' | 'add' | 'del'; text: string }[] {
  const a = before.split(/\r?\n/), b = after.split(/\r?\n/)
  let s = 0; while (s < a.length && s < b.length && a[s] === b[s]) s++
  let e = 0; while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++
  const x = a.slice(s, a.length - e), y = b.slice(s, b.length - e)
  const w = y.length + 1, t = new Uint32Array((x.length + 1) * w)
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--)
    t[i * w + j] = x[i] === y[j] ? t[(i + 1) * w + j + 1]! + 1 : Math.max(t[(i + 1) * w + j]!, t[i * w + j + 1]!)
  const out: { kind: 'same' | 'add' | 'del'; text: string }[] = a.slice(0, s).map((text) => ({ kind: 'same', text }))
  let i = 0, j = 0
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) { out.push({ kind: 'same', text: x[i]! }); i++; j++ }
    else if (j >= y.length || (i < x.length && t[(i + 1) * w + j]! >= t[i * w + j + 1]!)) out.push({ kind: 'del', text: x[i++]! })
    else out.push({ kind: 'add', text: y[j++]! })
  }
  return out.concat(a.slice(a.length - e).map((text) => ({ kind: 'same', text })))
}
