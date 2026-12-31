// Watchtower by marksmanx
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations')
/** Earlier texts of a migration that differ only in a comment: databases made with them are fine. */
const SAME: Record<string, string> = { '003_player_logs.sql': '18706252ab08d8dd18675a81ffcc7e7e6117639526729af8f87554c26a3bc751', '004_player_logs_search.sql': 'e66ec126942f94feb3df1aea3a020bd3b9648157968b9b696d39d69ad7312d8b' }
export type Row = Record<string, any>

export class Db {
  file: string
  #db!: DatabaseSync
  #cache = new Map<string, StatementSync>()
  #depth = 0

  constructor(file: string) {
    this.file = file
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
    this.#open()
  }

  #open() {
    this.#db = new DatabaseSync(this.file)
    // recursive_triggers: without it INSERT OR REPLACE skips the audit_no_delete trigger.
    this.#db.exec('PRAGMA foreign_keys=ON; PRAGMA recursive_triggers=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=3000;')
    this.#migrate()
  }

  #migrate() {
    this.#db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, sha256 TEXT NOT NULL, applied_at INTEGER NOT NULL)')
    const done = new Map(this.all('SELECT name, sha256 FROM schema_migrations').map((r) => [r.name, r.sha256]))
    const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()
    for (const name of done.keys()) if (!files.includes(name)) throw new Error(`This database was made by a newer Watchtower (${name}). Update Watchtower first.`)
    const pending = files.filter((f) => !done.has(f))
    if (pending.length && done.size && this.file !== ':memory:') this.snapshot(`${this.file}.before-${pending[0]!.replace('.sql', '')}`)
    for (const name of files) {
      const sql = readFileSync(join(MIGRATIONS, name), 'utf8').replaceAll('\r\n', '\n')
      const sha = createHash('sha256').update(sql).digest('hex')
      if (done.has(name)) { if (done.get(name) !== sha && done.get(name) !== SAME[name]) throw new Error(`Migration ${name} changed after it ran.`); continue }
      this.tx(() => { this.#db.exec(sql); this.run('INSERT INTO schema_migrations VALUES (?,?,?)', name, sha, Date.now()) })
    }
  }

  #st(sql: string) {
    let s = this.#cache.get(sql)
    if (!s) { s = this.#db.prepare(sql); this.#cache.set(sql, s) }
    return s
  }
  run(sql: string, ...p: SQLInputValue[]) { const r = this.#st(sql).run(...p); return { id: Number(r.lastInsertRowid), changes: Number(r.changes) } }
  get<T = Row>(sql: string, ...p: SQLInputValue[]) { return this.#st(sql).get(...p) as T | undefined }
  all<T = Row>(sql: string, ...p: SQLInputValue[]) { return this.#st(sql).all(...p) as T[] }

  tx<T>(fn: () => T): T {
    if (this.#depth) return fn()
    this.#db.exec('BEGIN IMMEDIATE'); this.#depth++
    try { const r = fn(); this.#db.exec('COMMIT'); return r } catch (e) { this.#db.exec('ROLLBACK'); throw e } finally { this.#depth-- }
  }

  /** Consistent copy of the live database. */
  snapshot(to: string) { rmSync(to, { force: true }); this.#db.prepare('VACUUM INTO ?').run(to) }

  /** Replaces the database with a copy. Puts the old one back if the copy cannot be opened. */
  replaceWith(from: string) {
    const check = new DatabaseSync(from, { readOnly: true })
    try {
      const ok = check.prepare('PRAGMA integrity_check').get() as Row
      if (ok.integrity_check !== 'ok') throw new Error('The database in this backup is damaged.')
      if (!check.prepare("SELECT 1 FROM sqlite_master WHERE name='schema_migrations'").get()) throw new Error('This is not a Watchtower database.')
    } finally { check.close() }
    const old = `${this.file}.replaced`
    this.snapshot(old); this.close()
    const swap = (src: string) => { for (const s of ['-wal', '-shm']) rmSync(this.file + s, { force: true }); copyFileSync(src, this.file); this.#open() }
    try { swap(from) } catch (e) { try { this.#db.close() } catch { /* never opened */ } this.#cache.clear(); swap(old); throw e }
    if (existsSync(old)) rmSync(old)
  }

  close() { this.#cache.clear(); this.#db.close() }
}
