// Watchtower by marksmanx
import type { Moderator } from './bridge.ts'
import type { Db, Row } from './db.ts'
import { bad, missing } from './errors.ts'
import { SYSTEM, type Actor, type Logs } from './logs.ts'
import type { GameServer } from './server.ts'

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
export interface ScheduleInput { timeOfDay: string; days: string[]; warnMinutes: number[]; preCommands: string[]; enabled: boolean }
interface Pending { at: number; scheduleId: number | null; warn: number[]; commands: string[]; sent: Set<number>; ranCommands: boolean }

/** Next moment this schedule fires after `from`, in local time. */
export function nextRun(time: string, days: string, from: number) {
  const [h, m] = time.split(':').map(Number), list = days.split(',')
  for (let i = 0; i < 8; i++) { const d = new Date(from); d.setDate(d.getDate() + i); d.setHours(h!, m!, 0, 0); if (d.getTime() > from && list.includes(DAYS[d.getDay()]!)) return d.getTime() }
  return null
}
const inWords = (min: number) => (min === 1 ? '1 minute' : `${min} minutes`)

export class Scheduler {
  #db: Db; #server: GameServer; #mod: Moderator; #logs: Logs; #timer: NodeJS.Timeout | null = null; #next: Pending | null = null; #once: Pending | null = null; #busy = false
  onDaily: (now: Date) => void = () => {}
  constructor(db: Db, server: GameServer, mod: Moderator, logs: Logs) { this.#db = db; this.#server = server; this.#mod = mod; this.#logs = logs; this.#plan() }
  start() { this.#timer = setInterval(() => void this.tick(Date.now()), 1000) }
  close() { if (this.#timer) clearInterval(this.#timer) }
  get restartAt() { const p = this.#pending(); return p && this.#server.state === 'running' ? p.at : null }
  #pending() { return !this.#next || (this.#once && this.#once.at <= this.#next.at) ? this.#once : this.#next }

  list() { return this.#db.all('SELECT * FROM schedules ORDER BY time_of_day').map((r) => ({ ...r, days: r.days.split(','), warn_minutes: JSON.parse(r.warn_minutes), pre_commands: JSON.parse(r.pre_commands), nextAt: r.enabled ? nextRun(r.time_of_day, r.days, Date.now()) : null })) as Row[] }
  save(actor: Actor, id: number | null, s: ScheduleInput) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s.timeOfDay)) throw bad('Use a time such as 06:00.')
    const days = DAYS.filter((d) => s.days.includes(d)); if (!days.length) throw bad('Choose at least one day.')
    const warn = [...new Set(s.warnMinutes)].filter((n) => Number.isInteger(n) && n > 0 && n <= 180).sort((a, b) => b - a)
    const v = [s.timeOfDay, days.join(','), JSON.stringify(warn), JSON.stringify(s.preCommands.map((c) => c.trim()).filter(Boolean).slice(0, 20)), s.enabled ? 1 : 0] as const
    if (id === null) id = this.#db.run('INSERT INTO schedules(time_of_day,days,warn_minutes,pre_commands,enabled) VALUES (?,?,?,?,?)', ...v).id
    else if (!this.#db.run('UPDATE schedules SET time_of_day=?,days=?,warn_minutes=?,pre_commands=?,enabled=?,skip_next=0 WHERE id=?', ...v, id).changes) throw missing('Schedule')
    this.#logs.audit(actor, { action: 'schedule.save', targetType: 'schedule', targetId: id, targetName: s.timeOfDay, after: s }); this.#plan(); return id
  }
  remove(actor: Actor, id: number) { if (!this.#db.run('DELETE FROM schedules WHERE id=?', id).changes) throw missing('Schedule'); this.#logs.audit(actor, { action: 'schedule.delete', targetType: 'schedule', targetId: id }); this.#plan() }
  skip(actor: Actor, id: number, skip: boolean) { if (!this.#db.run('UPDATE schedules SET skip_next=? WHERE id=?', skip ? 1 : 0, id).changes) throw missing('Schedule'); this.#logs.audit(actor, { action: 'schedule.skip', targetType: 'schedule', targetId: id, after: { skip } }); this.#plan() }
  restartIn(actor: Actor, minutes: number | null) {
    if (minutes === null) this.#once = null
    else { if (!(minutes >= 1 && minutes <= 1440)) throw bad('Choose between 1 and 1440 minutes.'); this.#once = { at: Date.now() + minutes * 60_000, scheduleId: null, warn: [60, 30, 15, 5, 1].filter((m) => m <= minutes), commands: [], sent: new Set(), ranCommands: false } }
    this.#logs.audit(actor, { action: minutes === null ? 'schedule.cancel' : 'schedule.restart_in', after: { minutes } }); this.#server.emit('status')
  }

  #plan(from = Date.now()) {
    let best: Pending | null = null
    for (const r of this.#db.all('SELECT * FROM schedules WHERE enabled=1')) {
      let at = nextRun(r.time_of_day, r.days, from); if (at && r.skip_next) at = nextRun(r.time_of_day, r.days, at)
      if (at && (!best || at < best.at)) best = { at, scheduleId: r.id, warn: JSON.parse(r.warn_minutes), commands: JSON.parse(r.pre_commands), sent: new Set(), ranCommands: false }
    }
    const old = this.#next
    if (best && old && old.at === best.at && old.scheduleId === best.scheduleId) best.sent = old.sent
    this.#next = best; this.#server.emit('status')
  }
  #lastMinute = ''
  async tick(now: number) {
    const d = new Date(now), minute = `${d.getDate()} ${d.getHours()}:${d.getMinutes()}`
    if (minute !== this.#lastMinute) { this.#lastMinute = minute; this.onDaily(d); this.#db.run("UPDATE schedules SET skip_next=0 WHERE skip_next=1 AND time_of_day=? AND instr(days,?)>0", `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, DAYS[d.getDay()]!).changes && this.#plan(now) }
    const p = this.#pending(); if (!p || this.#busy) return
    if (now > p.at + 120_000) { if (p === this.#once) this.#once = null; else this.#plan(now); return }   // the PC was asleep: do not restart late
    if (this.#server.state !== 'running') { if (now >= p.at) { if (p === this.#once) this.#once = null; else this.#plan(now) } return }
    const left = (p.at - now) / 60_000
    const due = p.warn.filter((w) => left <= w && !p.sent.has(w))
    if (due.length && left > 0) { due.forEach((w) => p.sent.add(w)); const w = Math.max(1, Math.round(left)); this.#mod.announce(SYSTEM, `The server restarts in ${inWords(w)}.`, false, w <= 1 ? 'urgent' : 'warning').catch(() => {}) }
    if (left <= 5 / 60 && !p.ranCommands) { p.ranCommands = true; for (const c of p.commands) try { this.#server.type(c) } catch (e: any) { this.#server.note(`Command before restart was not run: ${e.message}`, 'warn') } }
    if (left > 0) return
    this.#busy = true
    if (p === this.#once) this.#once = null
    try { await this.#server.restart('restarted on schedule') } catch (e: any) { this.#logs.write({ category: 'server', event: 'server.restart_failed', severity: 'danger', message: `The scheduled restart failed: ${e.message}` }) } finally { this.#busy = false; this.#plan(now + 1000) }
  }
}
