// Watchtower by marksmanx
import { useEffect } from 'react'
import { ArrowsClockwise, Check, WarningCircle } from '@phosphor-icons/react'
import type { Diagnostics as Data, TelemetryPoint } from '@watchtower/protocol'
import { ago, short, size, useApi, useNow, useStatus, useTopic, when } from '../lib.ts'
import { Button, Copy, Link, Loaded, Notice, Page, Panel, Table, Td, Th, toast } from '../ui.tsx'
import { pct } from '../Kpis.tsx'

function useDiagnostics() { const q = useApi<Data>('/diagnostics'), s = useStatus()?.state; useEffect(() => { const t = setInterval(() => { if (!document.hidden) void q.reload() }, 30_000); return () => clearInterval(t) }, [q.reload]); useEffect(() => { if (q.data) void q.reload() }, [s]); return q }
const Bar = ({ v, tone }: { v: number; tone?: string }) => <i className="meter" data-t={tone} aria-hidden><i style={{ transform: `scaleX(${Math.min(1, v)})` }} /></i>
const used = (d: Data) => (d.disk ? 1 - d.disk.free / d.disk.total : 0), tight = (d: Data) => (used(d) > 0.95 ? 'bad' : used(d) > 0.88 ? 'warn' : undefined)
const Ok = ({ ok, text }: { ok: boolean; text: string }) => <dd data-t={ok ? 'ok' : 'warn'}>{ok ? <Check weight="bold" aria-hidden /> : <WarningCircle weight="fill" aria-hidden />}{text}</dd>
/** The short version, at the bottom of the dashboard. */
export function HostFacts({ strip }: { strip?: boolean }) {
  const q = useDiagnostics(), now = useNow(60_000)
  return <section className={`panel ${strip ? 'a-host' : ''}`}><header className="ph"><h2>Host diagnostics</h2><Link to="/diagnostics" className="text-xs text-soft underline hover:text-ink">Details</Link></header>
    <Loaded q={q} rows={2}>{(d) => <dl className="facts">
      <div><dt>Disk {d.disk?.path}</dt><dd>{d.disk ? <>{size(d.disk.free)} free of {size(d.disk.total)}<Bar v={used(d)} tone={tight(d)} /></> : 'Not available'}</dd></div>
      <div><dt>Database</dt><dd>{size(d.database.size)}</dd></div><div><dt>Last backup</dt><dd>{d.backups.lastAt ? ago(d.backups.lastAt, now) : 'None yet'}</dd></div><div><dt>ZexM</dt><dd>{d.versions.sixm.replace(/^6M\s*/, '') || 'Start it once'}</dd></div><div><dt>Node.js</dt><dd>{d.versions.node}</dd></div>
      {d.ports.map((p) => <div key={p.label}><dt>{p.label}, port {p.port}</dt><Ok ok={p.ok} text={p.text} /></div>)}</dl>}</Loaded></section>
}
export function Diagnostics() {
  const q = useDiagnostics(), s = useStatus(), t = useTopic<TelemetryPoint[]>('telemetry')?.at(-1), F = ({ rows }: { rows: [string, any][] }) => <dl className="facts two">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt>{v?.type === Ok ? v : <dd>{v}</dd>}</div>)}</dl>
  const report = (d: Data) => [`Watchtower ${d.versions.watchtower}, resource ${d.versions.resource || 'not seen'}`, `ZexM ${d.versions.sixm || 'not seen'}, Node ${d.versions.node}, ${d.versions.system}`, `${d.host.cpu}, ${d.host.threads} threads, ${size(d.host.memoryMb * 1048576)}`, `Server ${s?.state}, resource ${s?.bridge ? 'connected' : 'not connected'}`, ...(d.disk ? [`Disk ${size(d.disk.free)} free of ${size(d.disk.total)}`] : []), ...d.ports.map((p) => `Port ${p.port} ${p.label}: ${p.text}`)].join('\n')
  return <Page title="Diagnostics" intro="The PC, the programs and the ports your server depends on. Checked again every 30 seconds." actions={<><Button onClick={() => navigator.clipboard.writeText(report(q.data!)).then(() => toast('Report copied. It has no address, name or password.'), () => toast('The browser did not allow copying.', 'bad'))} disabled={!q.data}>Copy report</Button><Button icon={ArrowsClockwise} onClick={q.reload}>Check now</Button></>}>
    <Loaded q={q} rows={10}>{(d) => <>
      {tight(d) && <Notice tone="warn">Disk {d.disk!.path} is almost full. Backups and logs stop when no space is left.</Notice>}
      {d.ports.filter((p) => !p.ok).map((p) => <Notice key={p.port} tone="warn">Port {p.port} ({p.label}): {p.text.toLowerCase()}. {p.text.startsWith('Used') ? 'The server cannot start until that program is closed.' : 'Look at the console for the reason.'}</Notice>)}
      <div className="grid gap-3 xl:grid-cols-2">
        <Panel flush title="This PC"><F rows={[['Processor', d.host.cpu || 'Unknown'], ['Threads', d.host.threads], ['CPU now', t?.hostCpu == null ? 'Not measured yet' : `${pct(t.hostCpu)}%`], ['Memory', `${t?.hostMemory == null ? '' : `${pct(t.hostMemory)}% of `}${size(d.host.memoryMb * 1048576)}`], [`Disk ${d.disk?.path ?? ''}`, d.disk ? <>{size(d.disk.free)} free of {size(d.disk.total)}<Bar v={used(d)} tone={tight(d)} /></> : 'Not available'], ['PC on for', short(d.host.upSeconds)]]} /></Panel>
        <Panel flush title="Versions"><F rows={[['Watchtower', d.versions.watchtower], ['In-game resource', d.versions.resource || 'Not seen yet'], ['ZexM server', d.versions.sixm || 'Start it once'], ['Node.js', d.versions.node], ['System', d.versions.system], ['Watchtower uses', `${Math.round(d.self.memoryMb)} MB, up ${short(d.self.upSeconds)}`]]} /></Panel>
        <Panel flush title="Ports"><Table head={<><Th>Port</Th><Th>Used by</Th><Th>State</Th></>}>{d.ports.map((p) => <tr key={p.label}><Td className="font-mono">{p.port}</Td><Td>{p.label}</Td><Td><span className="tag" data-t={p.ok ? 'ok' : 'warn'}>{p.text}</span></Td></tr>)}</Table><p className="px-4 py-3 text-sm text-soft">This checks from this PC. Whether players can reach you also depends on your router and firewall. They connect to <Copy text={s?.connect ?? ''} />.</p></Panel>
        <Panel flush title="Data" actions={<Link to="/backups" className="text-sm text-soft underline hover:text-ink">Backups</Link>}><F rows={[['Watchtower database', size(d.database.size)], ['Players', d.database.players.toLocaleString()], ['Journal entries', d.database.journal.toLocaleString()], ['Staff actions', d.database.audit.toLocaleString()], ['Backups', `${d.backups.count}, ${d.backups.size ? size(d.backups.size) : 'empty'}`], ['Last backup', d.backups.lastAt ? `${when(d.backups.lastAt)}, ${size(d.backups.lastSize ?? 0)}` : 'None yet']]} /></Panel>
      </div></>}</Loaded>
  </Page>
}
