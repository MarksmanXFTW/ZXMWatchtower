// Watchtower by marksmanx
import type { ReactNode } from 'react'
import { Flag } from '@phosphor-icons/react'
import type { ServerState, TelemetryPoint } from '@watchtower/protocol'
import { ago, short, useNow, useStatus, useTopic } from './lib.ts'
import type { Tint } from './ui.tsx'

export const STATE: Record<ServerState, [string, Tint | undefined]> = { running: ['Online', 'ok'], starting: ['Starting', 'info'], stopping: ['Stopping', 'info'], stopped: ['Offline', undefined], crashed: ['Crashed', 'bad'] }
export const pct = (v: number | null | undefined) => (v === null || v === undefined ? null : Math.round(v))
/** The six figures under the server bar, on every page. The PC is measured even while the server is off. */
export function Kpis() {
  const s = useStatus(), tel = useTopic<TelemetryPoint[]>('telemetry'), now = useNow(10_000), t = tel?.at(-1), fresh = t && now - t.at < 180_000 ? t : undefined
  if (!s) return <div className="panel h-19"><div className="skeleton h-full opacity-40" /></div>
  const on = s.state === 'running', [label, tone] = STATE[s.state], cpu = pct(fresh?.hostCpu), mem = pct(fresh?.hostMemory), total = (s.host?.memoryMb ?? 0) / 1024, gb = (mb: number) => (mb < 1024 ? `${Math.round(mb)} MB` : `${(mb / 1024).toFixed(1)} GB`), level = (v: number | null, warn: number, bad: number): Tint | undefined => (v === null ? undefined : v >= bad ? 'bad' : v >= warn ? 'warn' : undefined), stall = fresh?.worst ?? null
  const own = on && fresh ? { cpu: fresh.cpu, mb: fresh.memory } : null, max = s.maxPlayers ?? null
  const K = ({ name, value, unit, note, title, meter, tone }: { name: string; value: ReactNode; unit?: string | false; note: ReactNode; title?: string; meter?: number; tone?: Tint }) => <li className="kpi" data-t={tone} title={title}><h2>{name}</h2><p><b>{value}</b>{unit && <span>{unit}</span>}</p><small>{note}</small>{meter !== undefined && <i className="meter" aria-hidden><i style={{ transform: `scaleX(${Math.min(1, meter)})` }} /></i>}</li>
  return <ul className="panel kpis" aria-label="Key figures">
    {K({ name: 'Server', value: label, tone, note: on && s.startedAt ? `Up ${short((now - s.startedAt) / 1000)}` : s.stoppedAt ? `Stopped ${ago(s.stoppedAt, now)}` : on ? 'Started elsewhere' : 'Not started yet' })}
    {K({ name: 'Players', value: s.players, unit: max !== null && `/ ${max}`, meter: max ? s.players / max : undefined, note: on ? (typeof s.peak === 'number' ? `Peak ${s.peak} in 24 h` : 'Connected now') : 'Server is offline', title: 'ZexM has no join queue: when the server is full, players are refused.' })}
    {K({ name: 'Host CPU', value: cpu ?? 'None', unit: cpu !== null && '%', meter: (cpu ?? 0) / 100, tone: level(cpu, 75, 90), note: own?.cpu != null ? `ZexM uses ${Math.round(own.cpu)}%` : s.host ? `${s.host.threads} threads` : 'Not measured yet' })}
    {K({ name: 'Host memory', value: mem === null ? 'None' : (total * mem / 100).toFixed(1), unit: mem !== null && `/ ${Math.round(total)} GB`, meter: (mem ?? 0) / 100, tone: level(mem, 85, 95), note: own?.mb != null ? `ZexM uses ${gb(own.mb)}` : mem === null ? 'Not measured yet' : `${mem}% in use` })}
    {K({ name: 'Script delay', value: on && fresh?.delay != null ? fresh.delay.toFixed(1) : 'None', unit: on && fresh?.delay != null && 'ms', tone: on ? level(stall, 50, 200) : undefined, note: !on ? 'Measured while online' : s.slow == null ? 'Needs the in-game resource' : s.slow ? `${s.slow} ${s.slow === 1 ? 'stall' : 'stalls'} in the last hour` : 'No stalls in the last hour', title: 'How late scripts run. ZexM does not tell its own tick time. A stall is a moment when scripts stood still for 50 ms or more.' })}
    {K({ name: 'Active bans', value: s.bans ?? 'None', note: s.flagged ? <><Flag weight="fill" aria-hidden /> {s.flagged} online with a record</> : on ? 'Nobody online has a record' : 'Enforced when players join', title: 'A record is an active warning or an earlier ban.' })}
  </ul>
}
