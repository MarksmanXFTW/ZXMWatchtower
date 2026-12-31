// Watchtower by marksmanx
import { EventEmitter } from 'node:events'
import { spawn, type ChildProcess } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readSync, readFileSync, statSync } from 'node:fs'
import { connect } from 'node:net'
import { cpus, freemem, totalmem } from 'node:os'
import { dirname, join, parse } from 'node:path'
import type { ConsoleLine, ServerState, TelemetryPoint } from '@watchtower/protocol'
import type { ConfigFiles } from './cfg.ts'
import type { Db } from './db.ts'
import { bad, conflict } from './errors.ts'
import type { Logs } from './logs.ts'
import type { SettingsStore } from './settings.ts'

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms).unref())
export const portOpen = (port: number) => new Promise<boolean>((done) => {
  const s = connect({ host: '127.0.0.1', port, timeout: 1000 })
  s.once('connect', () => { s.destroy(); done(true) }).once('error', () => done(false)).once('timeout', () => { s.destroy(); done(false) })
})

/** Reads CPU time, memory and start time of a process without starting a program each time. */
class ProcessMeter {
  #ps: ChildProcess | null = null; #waiting: ((l: string) => void)[] = []; #buf = ''
  async read(pid: number): Promise<{ cpuMs: number; memoryMb: number; startedAt: number } | null> {
    if (process.platform === 'linux') {
      try {
        const st = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]!.split(' ')
        return { cpuMs: (Number(st[11]) + Number(st[12])) * 10, memoryMb: Number(st[21]) * 4096 / 1048576, startedAt: Number(st[19]) }
      } catch { return null }
    }
    if (process.platform !== 'win32') return null
    if (!this.#ps) {
      const script = '$ErrorActionPreference="SilentlyContinue";[Threading.Thread]::CurrentThread.CurrentCulture="en-US";while(($l=[Console]::In.ReadLine()) -ne $null){$p=Get-Process -Id $l;if($p){"$([long]$p.TotalProcessorTime.TotalMilliseconds) $($p.WorkingSet64) $($p.StartTime.ToFileTimeUtc())"}else{"-"}}'
      const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
      const gone = () => { if (this.#ps === ps) { this.#ps = null; this.#waiting.splice(0).forEach((f) => f('-')) } }
      ps.on('error', gone).on('exit', gone); ps.stdin.on('error', () => {})
      ps.stdout.on('data', (d) => { this.#buf += d; let i; while ((i = this.#buf.indexOf('\n')) >= 0) { this.#waiting.shift()?.(this.#buf.slice(0, i).trim()); this.#buf = this.#buf.slice(i + 1) } })
      this.#ps = ps
    }
    const line = await new Promise<string>((r) => { this.#waiting.push(r); this.#ps!.stdin!.write(`${pid}\n`) })
    const [cpu, mem, start] = line.split(' ').map(Number)
    return start ? { cpuMs: cpu!, memoryMb: mem! / 1048576, startedAt: start } : null
  }
  close() { this.#ps?.kill() }
}

/** Load of the whole PC, in percent, between two calls. */
class HostMeter {
  #last = this.#read()
  #read() { let busy = 0, all = 0; for (const c of cpus()) { const t = c.times, sum = t.user + t.nice + t.sys + t.idle + t.irq; all += sum; busy += sum - t.idle } return { busy, all } }
  read() { const a = this.#last, b = this.#read(), d = b.all - a.all; if (d > 0) this.#last = b; return { cpu: d > 0 ? Math.min(100, Math.max(0, (b.busy - a.busy) / d * 100)) : null, memory: (1 - freemem() / totalmem()) * 100 } }
}

/** Follows logs/serveur.log. The server makes a new file at each start, so a changed first line means "start again". */
export class LogTail {
  #file: () => string; #offset = 0; #head = ''; #rest = Buffer.alloc(0); #out: (line: string, old: boolean) => void
  constructor(file: () => string, out: (line: string, old: boolean) => void) { this.#file = file; this.#out = out }
  poll(old = false) {
    const f = this.#file(); if (!f || !existsSync(f)) return
    let fd: number; try { fd = openSync(f, 'r') } catch { return }
    try {
      const size = statSync(f).size, first = Buffer.alloc(Math.min(160, size)); readSync(fd, first, 0, first.length, 0)
      const head = first.toString('latin1')
      const n = Math.min(head.length, this.#head.length)
      if (size < this.#offset || head.slice(0, n) !== this.#head.slice(0, n)) { this.#offset = 0; this.#rest = Buffer.alloc(0) }
      this.#head = head
      while (this.#offset < size) {
        const b = Buffer.alloc(Math.min(1 << 20, size - this.#offset)), got = readSync(fd, b, 0, b.length, this.#offset); if (!got) break
        this.#offset += got
        let data = Buffer.concat([this.#rest, b.subarray(0, got)]), i
        while ((i = data.indexOf(10)) >= 0) { this.#out(data.subarray(0, i).toString('utf8').replace(/\r$/, ''), old); data = data.subarray(i + 1) }
        this.#rest = Buffer.from(data.length > 1 << 20 ? data.subarray(0, 0) : data)
      }
    } finally { closeSync(fd) }
  }
}

export function parseLogLine(raw: string): Omit<ConsoleLine, 'seq'> | null {
  if (!raw.trim()) return null
  try {
    const j = JSON.parse(raw); if (typeof j?.msg !== 'string') throw 0
    const [h, m, s] = String(j.time).split(':').map(Number), d = new Date(); d.setHours(h!, m!, s!, 0)
    if (d.getTime() > Date.now() + 60_000) d.setDate(d.getDate() - 1)   // written before midnight
    const lvl = String(j.lvl).toLowerCase()
    return { at: d.getTime() || Date.now(), level: /err|fatal/.test(lvl) ? 'error' : /warn|avert|attention/.test(lvl) ? 'warn' : 'info', source: String(j.src ?? '').slice(0, 64), text: j.msg.slice(0, 8000) }
  } catch { return { at: Date.now(), level: 'info', source: '', text: raw.slice(0, 8000) } }
}

const HISTORY = 2000, BACKOFF = [5, 15, 30, 60]
export const STALL_MS = 50
/** Starts, watches and stops the game server. Emits 'status', 'console', 'telemetry'. */
export class GameServer extends EventEmitter {
  state: ServerState = 'stopped'
  pid: number | null = null
  startedAt: number | null = null
  stoppedAt: number | null = null
  latest: TelemetryPoint | null = null
  info: { max: number | null; peak: number | null; version: string } = { max: null, peak: null, version: '' }
  lastError: string | null = null
  lines: ConsoleLine[] = []
  telemetry: TelemetryPoint[] = []
  /** Set by the bridge. */
  heartbeat: () => { at: number; delay: number | null; worst: number | null; players: number } | null = () => null
  childEnv: () => Record<string, string> = () => ({})
  #closed = false; #child: ChildProcess | null = null; #seq = 0; #crashes: number[] = []; #timer: NodeJS.Timeout | null = null; #fails = 0
  #host = new HostMeter(); #stalls: number[] = []; #stallsSeen = false
  #meter = new ProcessMeter(); #lastCpu: { ms: number; at: number } | null = null; #timers: NodeJS.Timeout[] = []; #tail: LogTail; #busy: Promise<unknown> = Promise.resolve()
  #db: Db; #cfg: ConfigFiles; #settings: SettingsStore; #logs: Logs; #data: string

  constructor(o: { db: Db; cfg: ConfigFiles; settings: SettingsStore; logs: Logs; dataDir: string }) {
    super()
    this.#db = o.db; this.#cfg = o.cfg; this.#settings = o.settings; this.#logs = o.logs; this.#data = o.dataDir
    this.#tail = new LogTail(() => (this.#s.dir ? join(dirname(this.#s.dir), 'logs', 'serveur.log') : ''), (raw) => { const l = parseLogLine(raw); if (l) this.#push(l) })
  }
  get #s() { return this.#settings.value.server }
  get canType() { return !!this.#child?.stdin?.writable }

  async init() {
    this.telemetry = this.#db.all('SELECT at, cpu_percent AS cpu, memory_mb AS memory, script_delay_ms AS delay, worst_delay_ms AS worst, players, host_cpu_percent AS hostCpu, host_memory_percent AS hostMemory FROM telemetry WHERE at>? ORDER BY at', Date.now() - 86400_000) as any
    this.stoppedAt = (this.#db.get("SELECT max(at) t FROM journal_logs WHERE category='server' AND event IN ('server.stop','server.crash','server.kill')")?.t as number | undefined) ?? null
    this.info = { ...this.info, ...this.#settings.raw('server_info') }
    const saved = this.#settings.raw<{ pid: number; startedAt: number; mark: number }>('server_process')
    if (saved) {
      const p = await this.#meter.read(saved.pid)
      if (p && p.startedAt === saved.mark) { this.pid = saved.pid; this.startedAt = saved.startedAt; this.#set('running'); this.note('Reconnected to the running server. Restart it to type commands here.') }
      else this.#settings.setRaw('server_process', undefined)
    }
    this.#tail.poll(true)
    this.#timers = [setInterval(() => this.#tail.poll(), 250), setInterval(() => void this.#measure(), 5000), setInterval(() => void this.#watch(), 5000), setTimeout(() => void this.#measure(), 1000)]
    if (this.#s.managed && this.#s.autoStart && this.state === 'stopped' && this.#s.exe) this.start().catch((e) => { this.lastError = e.message; this.emit('status') })
  }

  #push(l: Omit<ConsoleLine, 'seq'>) { const line = { ...l, seq: ++this.#seq }; this.lines.push(line); if (this.lines.length > HISTORY * 1.2) this.lines.splice(0, this.lines.length - HISTORY); this.emit('console', line) }
  note(text: string, level: ConsoleLine['level'] = 'info') { this.#push({ at: Date.now(), level, source: 'Watchtower', text }) }
  #set(s: ServerState) { if ((s === 'stopped' || s === 'crashed') && s !== this.state) this.stoppedAt = Date.now(); this.state = s; this.emit('status') }
  /** Times in the last hour that scripts stood still. Null while nothing measures it. */
  get slow() { const from = Date.now() - 3600_000; this.#stalls = this.#stalls.filter((t) => t > from); return this.#stallsSeen ? this.#stalls.length : null }
  #serial<T>(f: () => Promise<T>): Promise<T> { const p = this.#busy.then(f, f); this.#busy = p.catch(() => {}); return p }

  start() { return this.#serial(() => this.#start()) }
  async #start() {
    const { exe, dir, managed } = this.#s
    if (!managed) throw bad('The launcher controls this server. Turn on "Watchtower starts the server" in the settings.')
    if (!exe || !existsSync(exe) || !dir || !existsSync(dir)) throw bad('Choose the server folder first.', 'not_configured')
    if (this.state !== 'stopped' && this.state !== 'crashed') throw conflict('The server is already on.')
    this.#clearRetry()
    if (await portOpen(this.#cfg.port())) throw conflict(`Port ${this.#cfg.port()} is already in use. Stop the server in the ZexM launcher first.`)
    this.lastError = null; this.#set('starting')
    try { await this.#startDatabase() } catch (e: any) { this.note(e.message, 'warn') }
    mkdirSync(this.#data, { recursive: true })
    const out = join(this.#data, 'server-output.log'), fd = openSync(out, 'w')
    // Detached with file output, so a Watchtower crash does not take the game server down.
    const child = spawn(exe, ['--dossier', dir], { cwd: dirname(exe), detached: true, windowsHide: true, stdio: ['pipe', fd, fd], env: { ...process.env, ...this.childEnv() } })
    closeSync(fd); child.stdin!.on('error', () => {})
    const failed = await new Promise<Error | null>((r) => child.once('spawn', () => r(null)).once('error', r))
    if (failed) { this.lastError = `The server could not start: ${failed.message}`; this.#set('stopped'); throw bad(this.lastError) }
    this.#child = child; this.pid = child.pid!; this.startedAt = Date.now(); this.#fails = 0; this.#lastCpu = null
    child.once('exit', (code) => this.#exited(child, code))
    const p = await this.#meter.read(this.pid)
    if (p) this.#settings.setRaw('server_process', { pid: this.pid, startedAt: this.startedAt, mark: p.startedAt })
    this.emit('status')
    for (let i = 0; i < 120 && this.#child === child; i++) { if (await portOpen(this.#cfg.port())) break; await sleep(250) }
    if (this.#child !== child) throw bad(this.lastError ?? 'The server stopped while starting.')
    this.#set('running'); void this.#info()
    this.#logs.write({ category: 'server', event: 'server.start', message: 'The server started.' })
  }

  #exited(child: ChildProcess, code: number | null) {
    if (this.#child !== child) return
    const planned = this.state === 'stopping', early = this.state === 'starting'
    this.#gone()
    if (planned) return this.#set('stopped')
    this.#tail.poll()
    let tail = ''; try { tail = readFileSync(join(this.#data, 'server-output.log'), 'utf8').trim().split('\n').slice(-1)[0]!.slice(0, 300) } catch { /* no output */ }
    this.#crashed(early ? `The server stopped while starting (code ${code}). ${tail}` : `The server crashed (code ${code}).`)
  }
  #gone() { this.#child = null; this.pid = null; this.startedAt = null; this.#lastCpu = null; this.#settings.setRaw('server_process', undefined) }
  #crashed(message: string) {
    this.lastError = message; this.note(message, 'error')
    this.#logs.write({ category: 'server', event: 'server.crash', severity: 'danger', message })
    this.#set('crashed')
    if (!this.#s.autoRestart || !this.#s.managed) return
    const now = Date.now(); this.#crashes = this.#crashes.filter((t) => t > now - 600_000); this.#crashes.push(now)
    if (this.#crashes.length >= 5) { this.lastError = 'The server crashed 5 times in 10 minutes. Automatic restart is off until you start it again.'; this.#logs.write({ category: 'server', event: 'server.gave_up', severity: 'danger', message: this.lastError }); this.#crashes = []; return this.emit('status') }
    const wait = BACKOFF[Math.min(this.#crashes.length - 1, 3)]!
    this.note(`Restarting in ${wait} seconds.`)
    this.#timer = setTimeout(() => { this.#timer = null; this.start().catch((e) => { this.lastError = e.message; this.emit('status') }) }, wait * 1000)
  }
  #clearRetry() { if (this.#timer) clearTimeout(this.#timer); this.#timer = null }

  stop(reason = 'stopped by an admin') { this.#clearRetry(); return this.#serial(() => this.#stop(reason)) }
  async #stop(reason: string) {
    this.#clearRetry()
    if (this.state === 'crashed') return this.#set('stopped')
    if (this.state === 'stopped') return
    if (!this.#s.managed && !this.#child) throw bad('The launcher controls this server. Stop it there.')
    const child = this.#child, pid = this.pid
    this.#set('stopping')
    if (child?.stdin?.writable) { child.stdin.write('quit\n'); for (let i = 0; i < 150 && this.#child === child; i++) await sleep(100) }
    if (this.pid && this.pid === pid) { this.#kill(); for (let i = 0; i < 50 && (await this.#meter.read(pid!)); i++) await sleep(100); if (this.pid === pid) this.#gone() }
    this.#set('stopped')
    this.#logs.write({ category: 'server', event: 'server.stop', message: `The server was ${reason}.` })
    await this.stopDatabase()
  }
  async restart(reason = 'restarted by an admin') { if (this.state === 'running' || this.state === 'starting') await this.stop(reason); await this.start() }
  kill() {
    this.#clearRetry()
    if (!this.pid) throw conflict('The server is not running.')
    if (!this.#s.managed && !this.#child) throw bad('The launcher controls this server. Stop it there.')
    this.state = 'stopping'; this.#kill()
    if (!this.#child) { this.#gone(); this.#set('stopped') }
    this.#logs.write({ category: 'server', event: 'server.kill', severity: 'warn', message: 'The server was force-stopped by an admin.' })
  }
  #kill() { try { process.kill(this.pid!, 'SIGKILL') } catch { /* already gone */ } }

  type(line: string) {
    if (!this.canType) throw conflict(this.state === 'running' ? 'Restart the server from Watchtower to type commands.' : 'The server is not running.')
    this.#child!.stdin!.write(line.replace(/[\r\n]+/g, ' ') + '\n')
    this.#push({ at: Date.now(), level: 'info', source: '>', text: line })
  }

  async #measure() {
    const hb = this.heartbeat(), pid = this.pid
    const at = Date.now(), p = pid ? await this.#meter.read(pid) : null
    if (this.#closed) return
    let cpu: number | null = null
    if (p) { if (this.#lastCpu) cpu = Math.max(0, (p.cpuMs - this.#lastCpu.ms) / (at - this.#lastCpu.at) * 100); this.#lastCpu = { ms: p.cpuMs, at } }
    if (pid && !p && !this.#child && this.pid === pid) { this.#gone(); return this.#crashed('The server stopped unexpectedly.') }   // reconnected server
    const h = this.#host.read(), worst = hb?.worst ?? null
    if (worst !== null) { this.#stallsSeen = true; if (worst >= STALL_MS) this.#stalls.push(at) }
    const pt: TelemetryPoint = { at, cpu, memory: p && p.memoryMb, delay: hb?.delay ?? null, worst, players: hb?.players ?? 0, hostCpu: h.cpu, hostMemory: h.memory }
    this.latest = pt; this.emit('telemetry', pt)
    const last = this.telemetry.at(-1)
    if (!last || at - last.at >= 60_000) {
      this.telemetry.push(pt); if (this.telemetry.length > 1440) this.telemetry.shift()
      this.#db.run('INSERT OR REPLACE INTO telemetry(at,cpu_percent,memory_mb,script_delay_ms,players,host_cpu_percent,host_memory_percent,worst_delay_ms) VALUES (?,?,?,?,?,?,?,?)', at, pt.cpu, pt.memory, pt.delay, pt.players, pt.hostCpu, pt.hostMemory, pt.worst)
    }
  }
  /** Both a silent resource and a silent server are needed: a stopped resource alone must never cause a restart. */
  async #watch() {
    const s = this.#s
    if (!s.managed) {
      const on = s.dir ? await this.#info() : false
      if (this.#closed) return
      if (on !== (this.state === 'running')) { this.startedAt = on ? Date.now() : null; this.#set(on ? 'running' : 'stopped') }
      return
    }
    if (this.state !== 'running') return
    if (await this.#info() || this.#closed) { this.#fails = 0; return }
    this.#fails++
    const hb = this.heartbeat()
    if (this.#fails < 12 || (hb && Date.now() - hb.at < 60_000) || this.state !== 'running') return
    this.#fails = 0
    this.#kill()
    if (!this.#child) this.#gone(); else { const c = this.#child; c.removeAllListeners('exit'); this.#gone() }
    this.#crashed('The server stopped answering for a minute and was force-stopped.')
  }
  async #info() {
    let r: Response; try { r = await fetch(`http://127.0.0.1:${this.#cfg.port()}/6m/info`, { signal: AbortSignal.timeout(4000) }) } catch { return false }
    if (!r.ok) return false
    try {
      const j: any = await r.json(), n = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 ? v as number : null), next = { max: n(j.places), peak: n(j.pic_24h), version: typeof j.version === 'string' ? j.version.slice(0, 40) : '' }
      if (JSON.stringify(next) !== JSON.stringify(this.info) && !this.#closed) { this.info = next; this.#settings.setRaw('server_info', next); this.emit('status') }
    } catch { /* it answers, which is what matters */ }
    return true
  }
  /** The port of the database that server.cfg asks for, if it is on this PC. */
  get databasePort() { return this.#mariadb()?.port ?? null }

  // The launcher's MariaDB ------------------------------------------------------
  #mariadb() {
    const url = this.#cfg.convar('mysql_connection_string'); if (!url) return null
    const host = /@([^/:]+)(?::(\d+))?\//.exec(url), kv = /(?:host|server)=([^;]+)/i.exec(url)
    if (!/^(127\.0\.0\.1|localhost|::1)$/.test(host?.[1] ?? kv?.[1] ?? '')) return null
    const port = Number(host?.[2] ?? /port=(\d+)/i.exec(url)?.[1] ?? 3306)
    for (let d = dirname(this.#s.exe); d !== parse(d).root; d = dirname(d)) {
      const base = join(d, 'hebergement', 'donnees'), ini = join(base, 'mariadb-donnees', 'my.ini'), exe = join(base, 'mariadb', 'bin', 'mariadbd.exe')
      if (existsSync(ini) && existsSync(exe)) return { port, exe, ini }
    }
    return { port, exe: '', ini: '' }
  }
  async #startDatabase() {
    const m = this.#s.startDatabase ? this.#mariadb() : null
    if (!m || (await portOpen(m.port))) return
    if (!m.exe) throw new Error(`The database on port ${m.port} is not running, and Watchtower did not find it to start it.`)
    this.note('Starting the database.')
    const fd = openSync(join(this.#data, 'database-output.log'), 'w')
    const c = spawn(m.exe, [`--defaults-file=${m.ini}`, '--bind-address=127.0.0.1', '--console'], { detached: true, windowsHide: true, stdio: ['ignore', fd, fd] })
    closeSync(fd); let dead = false; c.on('error', () => (dead = true)).on('exit', () => (dead = true)); c.unref()
    for (let i = 0; i < 80 && !dead; i++) { if (await portOpen(m.port)) { this.#settings.setRaw('database_process', { pid: c.pid, mark: (await this.#meter.read(c.pid!))?.startedAt }); return } await sleep(250) }
    throw new Error('The database did not start. See database-output.log in the Watchtower data folder.')
  }
  /** Clean stop, and only of the MariaDB that Watchtower started itself. */
  async stopDatabase() {
    const d = this.#settings.raw<{ pid: number; mark: number }>('database_process'); if (!d) return
    this.#settings.setRaw('database_process', undefined)
    if ((await this.#meter.read(d.pid))?.startedAt !== d.mark || process.platform !== 'win32') return
    // MariaDB on Windows shuts down cleanly when this named event is set.
    await new Promise<void>((r) => spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `[Threading.EventWaitHandle]::OpenExisting('MySQLShutdown${d.pid}').Set()`], { windowsHide: true, stdio: 'ignore' }).on('exit', () => r()).on('error', () => r()))
    for (let i = 0; i < 100 && (await this.#meter.read(d.pid)); i++) await sleep(100)
  }

  /** Watchtower is closing. The game server stays on. */
  close() { this.#clearRetry(); this.#timers.forEach(clearInterval); this.#closed = true; this.#child?.unref(); this.#child = null; this.#meter.close() }
}
