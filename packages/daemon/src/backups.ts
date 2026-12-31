// Watchtower by marksmanx
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import type { ConfigFiles } from './cfg.ts'
import { sha256 } from './crypto.ts'
import type { Db, Row } from './db.ts'
import { bad, missing } from './errors.ts'
import { SYSTEM, type Actor, type Logs } from './logs.ts'
import type { SettingsStore } from './settings.ts'

type Kind = 'manual' | 'scheduled' | 'pre_save' | 'pre_restore'
/** A zip of the config files and the Watchtower database. Files holding passwords (sixm-secrets.cfg, keys) are left out. */
export class Backups {
  dir: string; #db: Db; #cfg: ConfigFiles; #logs: Logs; #settings: SettingsStore
  onRestored: () => void = () => {}
  constructor(dir: string, db: Db, cfg: ConfigFiles, logs: Logs, settings: SettingsStore) { this.dir = dir; this.#db = db; this.#cfg = cfg; this.#logs = logs; this.#settings = settings; mkdirSync(dir, { recursive: true }); this.sync() }
  /** Lists files on disk that the database does not know, which happens after a restore. */
  sync() {
    const known = new Set(this.#db.all('SELECT file_name FROM backups').map((r) => r.file_name)), files = new Set(readdirSync(this.dir).filter((f) => /^watchtower-[\w-]+\.zip$/.test(f)))
    for (const f of known) if (!files.has(f)) this.#db.run('DELETE FROM backups WHERE file_name=?', f)
    for (const f of files) if (!known.has(f)) try { const b = readFileSync(join(this.dir, f)), m = JSON.parse(strFromU8(unzipSync(b, { filter: (x) => x.name === 'manifest.json' })['manifest.json']!)); this.#db.run('INSERT INTO backups(file_name,kind,contents,size_bytes,sha256,created_at) VALUES (?,?,?,?,?,?)', f, m.kind, JSON.stringify(m.contents), b.length, sha256(b), m.createdAt) } catch { /* not one of ours */ }
  }
  list() { return this.#db.all('SELECT b.*, a.username AS author FROM backups b LEFT JOIN admins a ON a.id=b.created_by ORDER BY b.created_at DESC, b.id DESC').map((r) => ({ ...r, contents: JSON.parse(r.contents) })) as Row[] }
  create(actor: Actor, kind: Kind, withDatabase = true) {
    const now = Date.now(), files: Record<string, Uint8Array> = {}, contents: string[] = []
    for (const n of this.#cfg.list()) { files[`config/${n}`] = readFileSync(this.#cfg.path(n)); contents.push(n) }
    if (withDatabase) { const tmp = join(this.dir, `.tmp-${now}.sqlite`); try { this.#db.snapshot(tmp); files['watchtower.sqlite'] = readFileSync(tmp) } finally { rmSync(tmp, { force: true }) } contents.push('watchtower.sqlite') }
    if (!contents.length) throw bad('There is nothing to back up yet.')
    files['manifest.json'] = strToU8(JSON.stringify({ kind, contents, createdAt: now }))
    const stamp = new Date(now).toISOString().slice(0, 19).replace(/[:T]/g, '-'), zip = zipSync(files, { level: 6 })
    let name = `watchtower-${stamp}-${kind}.zip`; for (let i = 2; existsSync(join(this.dir, name)); i++) name = `watchtower-${stamp}-${kind}-${i}.zip`
    writeFileSync(join(this.dir, name), zip)
    const { id } = this.#db.run('INSERT INTO backups(file_name,kind,contents,size_bytes,sha256,created_by,created_at) VALUES (?,?,?,?,?,?,?)', name, kind, JSON.stringify(contents), zip.length, sha256(Buffer.from(zip)), actor.id, now)
    if (kind === 'manual') this.#logs.audit(actor, { action: 'backup.create', targetType: 'backup', targetId: name })
    this.#prune(kind)
    return id
  }
  #prune(kind: Kind) {
    if (kind === 'manual') return
    const keep = kind === 'scheduled' ? this.#settings.value.backups.keep : 20
    for (const r of this.#db.all('SELECT id, file_name FROM backups WHERE kind=? ORDER BY created_at DESC, id DESC LIMIT -1 OFFSET ?', kind, keep)) { rmSync(join(this.dir, r.file_name), { force: true }); this.#db.run('DELETE FROM backups WHERE id=?', r.id) }
  }
  file(id: number) { const r = this.#db.get('SELECT * FROM backups WHERE id=?', id); if (!r || !existsSync(join(this.dir, r.file_name))) throw missing('Backup'); return { ...r, path: join(this.dir, r.file_name) } as Row }
  remove(actor: Actor, id: number) { const r = this.file(id); rmSync(r.path); this.#db.run('DELETE FROM backups WHERE id=?', id); this.#logs.audit(actor, { action: 'backup.delete', targetType: 'backup', targetId: r.file_name }) }
  restore(actor: Actor, id: number, parts: { config: boolean; database: boolean }) {
    const r = this.file(id), bytes = readFileSync(r.path)
    if (sha256(bytes) !== r.sha256) throw bad('This backup file was changed or damaged, so it was not restored.')
    const z = unzipSync(bytes); if (!parts.config && !parts.database) throw bad('Choose what to restore.')
    if (parts.database && !z['watchtower.sqlite']) throw bad('This backup does not contain the database.')
    if (parts.config && !Object.keys(z).some((n) => n.startsWith('config/'))) throw bad('This backup does not contain the config files.')
    this.create(actor, 'pre_restore')
    if (parts.database) {
      const tmp = join(this.dir, `.restore-${Date.now()}.sqlite`)
      try { writeFileSync(tmp, z['watchtower.sqlite']!); this.#db.replaceWith(tmp) } finally { rmSync(tmp, { force: true }) }
      this.sync(); this.#settings.reload(); this.onRestored()
    }
    if (parts.config) for (const [n, d] of Object.entries(z)) if (n.startsWith('config/')) this.#cfg.write(n.slice(7), strFromU8(d))
    this.#logs.audit(actor, { action: 'backup.restore', targetType: 'backup', targetId: r.file_name, after: parts })
  }
  daily(now: Date) {
    const s = this.#settings.value.backups, hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
    if (s.daily && hm === s.time) try { this.create(SYSTEM, 'scheduled') } catch (e: any) { this.#logs.write({ category: 'server', event: 'backup.failed', severity: 'danger', message: `The daily backup failed: ${e.message}` }) }
  }
}
