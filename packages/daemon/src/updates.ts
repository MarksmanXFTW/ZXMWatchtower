// Watchtower by marksmanx
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { unzipSync } from 'fflate'
import type { UpdateStatus } from '@watchtower/protocol'
import { sha256 } from './crypto.ts'
import type { Db } from './db.ts'
import { bad, conflict } from './errors.ts'

export const ASSET = 'watchtower.zip'
export const EXIT_UPDATE = 75   // tells start.cmd to put the new version in place
const LIMIT = 60 << 20, EVERY = 6 * 3600_000

/** 'owner/name' from the repository field of package.json; '' if it is not a GitHub address. */
export const repoOf = (v: unknown) => /github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(typeof v === 'string' ? v : (v as any)?.url ?? '')?.[1] ?? ''
/** Is version a newer than b? Only plain numbers such as 1.2.0. */
export const newer = (a: string, b: string) => { const p = (v: string) => /^\d+\.\d+\.\d+$/.test(v) ? v.split('.').map(Number) : null, x = p(a), y = p(b); if (!x || !y) return false; for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! > y[i]!; return false }

const run = (cmd: string, cwd: string, env: NodeJS.ProcessEnv = process.env, ms = 5 * 60_000) => new Promise<void>((ok, no) => {
  const c = spawn(cmd, { cwd, shell: true, windowsHide: true, env, stdio: ['ignore', 'pipe', 'pipe'], timeout: ms }); let out = ''
  for (const s of [c.stdout, c.stderr]) s.on('data', (d) => (out = (out + d).slice(-4000)))
  c.once('error', no).once('close', (code) => (code === 0 ? ok() : no(new Error(`${cmd.split(' ').slice(0, 2).join(' ')} ended with ${code}\n${out}`))))
})

export interface UpdatesOptions { root: string; db: Db; version: string; repo: string; launched: boolean; enabled: () => boolean; fetch?: typeof fetch; prepare?: (dir: string) => Promise<void> }
/** Looks at the releases of the GitHub repository, and gets a new one ready. start.cmd puts it in place. */
export class Updates {
  #o: UpdatesOptions; #timer?: NodeJS.Timeout; #first?: NodeJS.Timeout; #asset: { url: string; sha: string } | null = null
  #s: Pick<UpdateStatus, 'latest' | 'notes' | 'url' | 'checkedAt' | 'error' | 'step'> = { latest: null, notes: '', url: '', checkedAt: null, error: null, step: 'idle' }
  /** Closes Watchtower so that start.cmd can finish. */
  onReady: () => void = () => {}
  constructor(o: UpdatesOptions) { this.#o = o }

  get status(): UpdateStatus {
    const { version, repo, launched, root } = this.#o, available = !!this.#s.latest && newer(this.#s.latest, version)
    const blocked = !repo ? 'This copy does not know its GitHub page.' : existsSync(join(root, '.git')) ? 'This is a Git copy: update it with git pull.' : !launched ? 'Start Watchtower with start.cmd to update from here.' : available && !this.#asset ? 'This release has no file that Watchtower can check. Download it from its page.' : null
    return { ...this.#s, current: version, repo, available, blocked }
  }
  start() { const go = () => { if (this.#o.enabled()) void this.check().catch(() => {}) }; this.#first = setTimeout(go, 5000); this.#timer = setInterval(go, EVERY); this.#first.unref(); this.#timer.unref() }
  close() { clearTimeout(this.#first); clearInterval(this.#timer) }

  async check() {
    const { repo } = this.#o; if (!repo || this.#busy) return this.status
    try {
      const r = await (this.#o.fetch ?? fetch)(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'watchtower' }, signal: AbortSignal.timeout(15_000) })
      if (r.status === 404) { this.#s = { ...this.#s, latest: null, checkedAt: Date.now(), error: null }; return this.status }   // nothing released yet
      if (!r.ok) throw new Error(r.status === 403 || r.status === 429 ? 'GitHub asks to wait. Try again in an hour.' : `GitHub answered ${r.status}.`)
      const d: any = await r.json(), latest = String(d.tag_name ?? '').replace(/^v/, ''), a = (Array.isArray(d.assets) ? d.assets : []).find((x: any) => x?.name === ASSET)
      const sha = /^sha256:([0-9a-f]{64})$/.exec(a?.digest ?? '')?.[1], url = String(a?.browser_download_url ?? '')
      this.#asset = sha && url.toLowerCase().startsWith(`https://github.com/${repo}/releases/download/`.toLowerCase()) ? { url, sha } : null
      this.#s = { ...this.#s, latest, notes: String(d.body ?? '').slice(0, 20_000), url: `https://github.com/${repo}/releases/latest`, checkedAt: Date.now(), error: null }
    } catch (e: any) { this.#s = { ...this.#s, checkedAt: Date.now(), error: e.name === 'TimeoutError' || e.message === 'fetch failed' ? 'GitHub could not be reached.' : e.message } }
    return this.status
  }
  get #busy() { return this.#s.step === 'download' || this.#s.step === 'prepare' || this.#s.step === 'restart' }

  /** Starts the update and answers at once. The page follows the steps. */
  install() {
    const s = this.status
    if (this.#busy) throw conflict('An update is already running.')
    if (!s.available) throw bad('There is no newer version.')
    if (s.blocked) throw conflict(s.blocked)
    this.#s = { ...this.#s, step: 'download', error: null }
    return this.#install(s.latest!, this.#asset!).catch((e: any) => { console.error('The update failed:', e); rmSync(join(this.#o.root, '.update'), { recursive: true, force: true }); this.#s = { ...this.#s, step: 'failed', error: `${String(e.message).split('\n')[0]} Nothing was changed.` } })
  }
  async #install(version: string, asset: { url: string; sha: string }) {
    const base = join(this.#o.root, '.update'), dir = join(base, 'new'); rmSync(base, { recursive: true, force: true }); mkdirSync(dir, { recursive: true })
    const r = await (this.#o.fetch ?? fetch)(asset.url, { headers: { 'user-agent': 'watchtower' }, signal: AbortSignal.timeout(5 * 60_000) })
    if (!r.ok) throw new Error(`GitHub answered ${r.status}.`)
    if (Number(r.headers.get('content-length')) > LIMIT) throw new Error('The file is too big.')
    const zip = Buffer.from(await r.arrayBuffer()); if (zip.length > LIMIT) throw new Error('The file is too big.')
    if (sha256(zip) !== asset.sha) throw new Error('The file is not the one GitHub announced.')
    for (const [name, data] of Object.entries(unzipSync(zip))) {
      const to = resolve(dir, name); if (!to.startsWith(dir + sep)) throw new Error('The file holds a path that is not allowed.')
      if (/[\\/]$/.test(name)) continue
      if (/^(data|node_modules|\.update|\.git)([\\/]|$)/i.test(name)) throw new Error('The file holds a folder that is not allowed.')
      mkdirSync(dirname(to), { recursive: true }); writeFileSync(to, data)
    }
    for (const f of ['package.json', 'start.cmd', 'packages/daemon/src/main.ts', 'packages/web/dist/index.html', 'resource/watchtower/fxmanifest.lua']) if (!existsSync(join(dir, f))) throw new Error('The file is not complete.')
    if (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version !== version) throw new Error('The file holds another version.')
    this.#s = { ...this.#s, step: 'prepare' }
    await (this.#o.prepare ?? ((d) => this.#prepare(d)))(dir)
    writeFileSync(join(base, 'ready.json'), JSON.stringify({ from: this.#o.version, to: version }))
    this.#s = { ...this.#s, step: 'restart' }
    setTimeout(() => this.onReady(), 1500).unref()   // the page reads this step first
  }
  /** Gets the parts of the new version, then lets it open a copy of the database: a version that cannot start is never put in place. */
  async #prepare(dir: string) {
    await run('npm ci --omit=dev --ignore-scripts --no-audit --no-fund', dir)
    const copy = join(dir, '..', 'check.sqlite'); this.#o.db.snapshot(copy)
    await run('node packages/daemon/src/main.ts --check', dir, { ...process.env, WT_CHECK_DB: copy }, 60_000)
  }
}
