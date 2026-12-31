// Watchtower by marksmanx
import { EventEmitter } from 'node:events'
import type { JournalCategory, Severity } from '@watchtower/protocol'
import type { Db, Row } from './db.ts'
import { sha256 } from './crypto.ts'

export interface JournalEntry { category: JournalCategory; event: string; message: string; severity?: Severity; playerId?: number | null; targetId?: number | null; data?: unknown; at?: number }
export interface PlayerLog { at: number; license: string | null; citizenId: string | null; player: string | null; resource: string; script: string; category: string; message: string; metadata: string | null; coords: { x: number; y: number; z: number } | null }
export interface PlayerLogFilter { near?: { x: number; y: number; radius: number }; player?: number; citizenId?: string; category?: string; resource?: string; text?: string; from?: number; to?: number }
const PLAYER_SORTS = { time: null, category: 'l.category', player: 'l.player_name COLLATE NOCASE', character: 'l.citizen_id', script: 'l.script' } as const
export type PlayerLogSort = keyof typeof PLAYER_SORTS
export interface Actor { id: number | null; name: string; origin: 'web' | 'game' | 'discord' | 'system' }
export const SYSTEM: Actor = { id: null, name: 'Watchtower', origin: 'system' }
export interface AuditEntry { action: string; targetType?: string; targetId?: string | number; targetName?: string; before?: unknown; after?: unknown; outcome?: 'ok' | 'denied' | 'failed' }

const like = (q: string) => `%${q.replace(/[\\%_]/g, '\\$&')}%`
const HASHED = ['at', 'admin_id', 'admin_name', 'origin', 'action', 'target_type', 'target_id', 'target_name', 'before_json', 'after_json', 'outcome']
const auditHash = (prev: string, r: Row) => sha256(prev + JSON.stringify(HASHED.map((k) => r[k] ?? null)))

/** The journal (what happened on the server) and the audit log (what the staff did). Emits 'journal' and 'audit'. */
export class Logs extends EventEmitter {
  #db: Db
  constructor(db: Db) { super(); this.#db = db }

  write(e: JournalEntry) {
    const at = e.at ?? Date.now()
    const { id } = this.#db.run('INSERT INTO journal_logs(at,category,event,severity,player_id,target_id,message,data) VALUES (?,?,?,?,?,?,?,?)',
      at, e.category, e.event, e.severity ?? 'info', e.playerId ?? null, e.targetId ?? null, e.message.slice(0, 2000), e.data === undefined ? null : JSON.stringify(e.data))
    const row = this.#journal(this.#db.get(`${JOURNAL_SELECT} WHERE j.id=?`, id)!)
    this.emit('journal', row)
    return row
  }

  #journal(r: Row) { return { ...r, data: r.data ? JSON.parse(r.data) : null } as Row }

  search(q: { category?: string; severity?: string; player?: number; text?: string; before?: number; from?: number; to?: number; limit?: number }) {
    const where: string[] = [], p: (string | number)[] = []
    const any = (col: string, v?: string) => { const l = v?.split(',').filter(Boolean).slice(0, 20); if (l?.length) { where.push(`${col} IN (${l.map(() => '?').join(',')})`); p.push(...l) } }
    any('j.category', q.category); any('j.severity', q.severity)
    if (q.player) { where.push('(j.player_id=? OR j.target_id=?)'); p.push(q.player, q.player) }
    if (q.before) { where.push('j.id<?'); p.push(q.before) }
    if (q.from) { where.push('j.at>=?'); p.push(q.from) }
    if (q.to) { where.push('j.at<=?'); p.push(q.to) }
    const words = q.text?.match(/[\p{L}\p{N}_]+/gu)
    if (words?.length) { where.push('j.id IN (SELECT rowid FROM journal_fts WHERE journal_fts MATCH ?)'); p.push(words.map((w) => `"${w}"*`).join(' ')) }
    const limit = Math.min(q.limit ?? 100, 5000)
    return this.#db.all(`${JOURNAL_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY j.id DESC LIMIT ${limit}`, ...p).map((r) => this.#journal(r))
  }

  /** Keeps a log that a resource wrote about a player. Its text and sizes are checked by the bridge. */
  writePlayer(e: PlayerLog) {
    const { id } = this.#db.run('INSERT INTO player_logs(at,license,citizen_id,player_name,resource,script,category,message,metadata,x,y,z) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', e.at, e.license, e.citizenId, e.player, e.resource, e.script, e.category, e.message, e.metadata, e.coords?.x ?? null, e.coords?.y ?? null, e.coords?.z ?? null)
    this.emit('player', id); return id
  }

  #playerWhere(q: PlayerLogFilter) {
    const where: string[] = [], p: (string | number)[] = [], and = (sql: string, ...v: (string | number)[]) => { where.push(sql); p.push(...v) }
    if (q.player !== undefined) and("l.license IN (SELECT value FROM player_identifiers WHERE type='license' AND player_id=?)", q.player)
    if (q.citizenId) and('l.citizen_id=?', q.citizenId)
    const starts = q.category?.split(',').filter(Boolean).slice(0, 20)
    if (starts?.length) and(`(${starts.map(() => '(l.category>=? AND l.category<?)').join(' OR ')})`, ...starts.flatMap((s) => [s, `${s}\u{10FFFF}`]))
    if (q.resource) and('(l.script=? OR l.resource=?)', q.resource, q.resource)
    if (q.from !== undefined) and('l.at>=?', q.from)
    if (q.to !== undefined) and('l.at<=?', q.to)
    if (q.near) { const { x, y, radius: r } = q.near; and('l.x BETWEEN ? AND ? AND l.y BETWEEN ? AND ? AND (l.x-?)*(l.x-?)+(l.y-?)*(l.y-?)<=?', x - r, x + r, y - r, y + r, x, x, y, y, r * r) }
    const words = q.text?.match(/[\p{L}\p{N}_]+/gu)
    if (words?.length) and('l.id IN (SELECT rowid FROM player_logs_fts WHERE player_logs_fts MATCH ?)', words.map((w) => `"${w}"*`).join(' '))
    return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', p }
  }
  /** One page. `category`: beginnings of names with commas, such as "money.,job.". `resource`: the script that asked, or the one that wrote the log. */
  searchPlayer(q: PlayerLogFilter & { sort?: PlayerLogSort; dir?: 'asc' | 'desc'; page?: number; limit?: number } = {}) {
    const { sql, p } = this.#playerWhere(q), dir = q.dir === 'asc' ? 'ASC' : 'DESC', by = PLAYER_SORTS[q.sort ?? 'time'], pageSize = q.limit ?? 100, page = q.page ?? 1
    // Equal values are always read newest first, and logs without the value come last.
    const order = by ? `${by} IS NULL, ${by} ${dir}, l.at DESC, l.id DESC` : `l.at ${dir}, l.id ${dir}`
    const rows = this.#db.all(`SELECT l.*, (SELECT i.player_id FROM player_identifiers i WHERE i.type='license' AND i.value=l.license) AS player_id FROM player_logs l ${sql} ORDER BY ${order} LIMIT ? OFFSET ?`, ...p, pageSize, (page - 1) * pageSize)
    return { rows: rows.map((r): Row => ({ ...r, metadata: r.metadata ? JSON.parse(r.metadata) : null })), total: this.#db.get(`SELECT count(*) n FROM player_logs l ${sql}`, ...p)!.n as number, page, pageSize }
  }
  /** What there is to choose from: the scripts, categories and characters, with how many logs each has. */
  playerFacets(q: Pick<PlayerLogFilter, 'player' | 'from' | 'to'>) {
    const { sql, p } = this.#playerWhere(q), by = (col: string, max: number) => this.#db.all<{ name: string; n: number }>(`SELECT ${col} AS name, count(*) AS n FROM player_logs l ${sql} ${sql ? 'AND' : 'WHERE'} ${col} IS NOT NULL GROUP BY ${col} ORDER BY n DESC, name LIMIT ${max}`, ...p)
    return { scripts: by('l.script', 300), categories: by('l.category', 300), characters: q.player === undefined ? [] : by('l.citizen_id', 50) }
  }

  /** Forgets what is older than this, in the journal and in the player logs. */
  prune(days: number) { const t = Date.now() - days * 86400_000; return this.#db.run('DELETE FROM journal_logs WHERE at<?', t).changes + this.#db.run('DELETE FROM player_logs WHERE at<?', t).changes }

  audit(actor: Actor, e: AuditEntry) {
    const json = (v: unknown) => (v === undefined ? null : JSON.stringify(v))
    const row = this.#db.tx(() => {
      const prev = this.#db.get('SELECT hash FROM audit_logs ORDER BY id DESC LIMIT 1')?.hash ?? '0'
      const r: Row = { at: Date.now(), admin_id: actor.id, admin_name: actor.name, origin: actor.origin, action: e.action, target_type: e.targetType ?? null,
        target_id: e.targetId === undefined ? null : String(e.targetId), target_name: e.targetName ?? null, before_json: json(e.before), after_json: json(e.after), outcome: e.outcome ?? 'ok' }
      const { id } = this.#db.run(`INSERT INTO audit_logs(${HASHED.join(',')},prev_hash,hash) VALUES (${HASHED.map(() => '?').join(',')},?,?)`, ...HASHED.map((k) => r[k]), prev, auditHash(prev, r))
      return { id, ...r }
    })
    this.emit('audit', row)
    return row
  }

  searchAudit(q: { admin?: number; action?: string; text?: string; origin?: string; outcome?: string; from?: number; targetType?: string; targetId?: string; before?: number; limit?: number }) {
    const where: string[] = [], p: (string | number)[] = []
    if (q.admin) { where.push('admin_id=?'); p.push(q.admin) }
    if (q.action) { where.push("action LIKE ? ESCAPE '\\'"); p.push(q.action.replace(/[\\%_]/g, '\\$&') + '%') }
    if (q.origin) { where.push('origin=?'); p.push(q.origin) }
    if (q.outcome) { where.push(q.outcome === 'ok' ? "outcome='ok'" : "outcome<>'ok'") }
    if (q.from) { where.push('at>=?'); p.push(q.from) }
    if (q.targetType) { where.push('target_type=?'); p.push(q.targetType) }
    if (q.targetId) { where.push('target_id=?'); p.push(q.targetId) }
    if (q.text) { where.push("(admin_name LIKE ?1 ESCAPE '\\' OR action LIKE ?1 ESCAPE '\\' OR target_name LIKE ?1 ESCAPE '\\' OR after_json LIKE ?1 ESCAPE '\\')".replaceAll('?1', '?')); for (let i = 0; i < 4; i++) p.push(like(q.text)) }
    if (q.before) { where.push('id<?'); p.push(q.before) }
    return this.#db.all(`SELECT * FROM audit_logs ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ${Math.min(q.limit ?? 100, 5000)}`, ...p)
  }

  /** Recomputes the whole chain. */
  verifyAudit(): { ok: boolean; rows: number; brokenAt: number | null } {
    let prev = '0', rows = 0
    for (const r of this.#db.all('SELECT * FROM audit_logs ORDER BY id')) {
      if (r.prev_hash !== prev || r.hash !== auditHash(prev, r)) return { ok: false, rows, brokenAt: r.id }
      prev = r.hash; rows++
    }
    return { ok: true, rows, brokenAt: null }
  }
}
const JOURNAL_SELECT = 'SELECT j.*, p.name AS player_name, t.name AS target_name FROM journal_logs j LEFT JOIN players p ON p.id=j.player_id LEFT JOIN players t ON t.id=j.target_id'
export { like }
