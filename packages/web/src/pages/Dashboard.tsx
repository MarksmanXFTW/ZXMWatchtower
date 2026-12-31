// Watchtower by marksmanx
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Archive, ArrowClockwise, ArrowsClockwise, CaretDown, ChartLine, ClockCountdown, Flag, IdentificationBadge, Megaphone, PlugsConnected, UserMinus, UsersThree } from '@phosphor-icons/react'
import { ANNOUNCE_STYLES, type AnnounceStyle, type OnlinePlayer, type ResourceInfo, type TelemetryPoint } from '@watchtower/protocol'
import { api, can, getMe, go, short, useApi, useNow, useQuery, useStatus, useTopic, when } from '../lib.ts'
import { Button, Dialog, Empty, Field, Link, Notice, Page, Select, Skeleton, Time, toast } from '../ui.tsx'
import { PerfChart } from '../PerfChart.tsx'
import { RowActions, moderate } from '../moderate.tsx'
import { JournalTag, hhmm } from './Logs.tsx'
import { HostFacts } from './Diagnostics.tsx'

const fail = (e: Error) => toast(e.message, 'bad')
export function Dashboard() {
  const s = useStatus(), tel = useTopic<TelemetryPoint[]>('telemetry')
  return <Page title="Dashboard" quiet>
    {s && s.state === 'running' && !s.bridge && <Notice tone="warn" action={getMe().isMaster && <Link to="/setup?step=install" className="font-medium text-tint underline">Check the installation</Link>}>The server is on, but its <b>watchtower</b> resource is not answering. Players, bans at the door and the in-game menu need it.</Notice>}
    <div className="dash">
      <Quick />
      <section className={`panel ${can('resources.control') ? 'a-chart' : 'wide'}`}>{!tel ? <Skeleton /> : tel.length < 2 ? <Empty icon={ChartLine} title="No measurements yet">The first ones appear within a minute.</Empty> : <PerfChart data={tel} max={s?.maxPlayers ?? null} />}</section>
      {can('resources.control') && <Health />}
      {can('logs.view') && <Journal wide={!can('players.view')} />}
      {can('players.view') && <Online wide={!can('logs.view')} />}
      {can('server.control') && <HostFacts strip />}
    </div>
  </Page>
}

function Quick() {
  const s = useStatus(), [text, set] = useState(''), [style, setStyle] = useState<AnnounceStyle>('info'), [q, setQ] = useQuery('announce'), ref = useRef<HTMLInputElement>(null), [plan, setPlan] = useState(false), now = useNow()
  useEffect(() => { if (q) { ref.current?.focus(); setQ('') } }, [q])
  const say = can('server.announce'), listed = !!s?.door && s.door !== 'off' && s.door !== 'admin', left = s?.restartAt ? Math.max(0, (s.restartAt - now) / 1000) : null
  const acts: ReactNode[] = [
    can('whitelist.manage') && s?.door && <button key="w" type="button" role="switch" className="tog" aria-checked={listed} disabled={s.door === 'admin'} title={s.door === 'admin' ? 'Maintenance is on: only admins can join.' : 'Only approved players can join'} onClick={() => api('POST', '/whitelist/switch', { on: !listed }).then(() => toast(listed ? 'Everyone can join, except banned players.' : 'The whitelist is on.'), fail)}><IdentificationBadge aria-hidden />Whitelist<i className="sw" aria-hidden /></button>,
    can('resources.control') && <Button key="r" icon={ArrowsClockwise} why={!s?.canType && 'The server must be started by Watchtower.'} onClick={() => api('POST', '/resources', { action: 'refresh' }).then(() => toast('The server looked for new resources.'))}>Refresh</Button>,
    can('backups.manage') && <Button key="b" icon={Archive} onClick={() => api('POST', '/backups').then(() => toast('Backup made.'))}>Back up</Button>,
    (can('server.schedule') || left !== null) && <Button key="p" icon={ClockCountdown} onClick={() => setPlan(true)}>{left === null ? 'Plan restart' : `Restart in ${left > 3600 ? short(left) : `${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')}`}`}</Button>,
    can('players.kick') && <Button key="k" tone="danger" icon={UserMinus} why={!s?.players && 'Nobody is connected.'} onClick={() => moderate('everyone', [])}>Kick all</Button>,
  ].filter(Boolean)
  if (!say && !acts.length) return null
  const off = !s?.bridge && (s?.state === 'running' ? 'The in-game resource is not connected.' : 'The server is off.')
  return <section className="panel a-quick" aria-label="Quick actions">
    {say && <form onSubmit={(e) => e.preventDefault()}><div className="say"><input ref={ref} className="field" aria-label="Announce to everyone" value={text} onChange={(e) => set(e.target.value)} placeholder="Announce to everyone" maxLength={500} /><Button type="submit" tone="primary" icon={Megaphone} disabled={!text.trim()} why={off} onClick={async () => { await api('POST', '/server/announce', { text, style }); set(''); toast('Announcement sent.') }}>Send</Button></div>
      <div className="seg sm" role="group" aria-label="Announcement style">{(Object.entries(ANNOUNCE_STYLES) as [AnnounceStyle, string][]).map(([k, l]) => <button type="button" key={k} data-t={{ info: 'info', warning: 'warn', urgent: 'bad' }[k]} aria-pressed={style === k} onClick={() => setStyle(k)}>{l}</button>)}</div></form>}
    {acts.length > 0 && <div className="acts">{acts}</div>}
    <Dialog open={plan} onClose={() => setPlan(false)} title="Next restart"><Plan close={() => setPlan(false)} /></Dialog>
  </section>
}
function Plan({ close }: { close: () => void }) {
  const s = useStatus(), at = s?.restartAt, [min, setMin] = useState('15')
  return <div className="space-y-4"><p className="text-soft">{at ? `${when(at)}. Players are warned before.` : s?.state === 'running' ? 'None is planned. Players are warned before it happens.' : 'Restarts are planned while the server is on.'}</p>
    {can('server.schedule') && <><Field label="Restart once, in">{(x) => <Select {...x} value={min} onChange={setMin} options={[['1', '1 minute'], ['5', '5 minutes'], ['15', '15 minutes'], ['30', '30 minutes'], ['60', '1 hour']]} />}</Field>
      <div className="flex flex-wrap justify-end gap-2"><Link to="/schedules" className="mr-auto self-center text-soft underline hover:text-ink">Daily restarts</Link>{at && <Button tone="ghost" onClick={() => api('POST', '/restart-in', { minutes: null }).then(() => { toast('One-time restart cancelled.'); close() })}>Cancel one-time</Button>}<Button tone="primary" why={s?.state !== 'running' && 'The server is off.'} onClick={() => api('POST', '/restart-in', { minutes: Number(min) }).then(() => { toast('Restart planned.'); close() })}>Plan</Button></div></>}</div>
}

const PICK: Record<string, string[] | null> = { All: null, Staff: ['moderation'], Chat: ['chat'], Players: ['connection', 'death', 'explosion'] }
function Journal({ wide }: { wide: boolean }) {
  const rows = useTopic<any[]>('journal'), [only, setOnly] = useState('All'), pick = PICK[only], list = rows?.filter((r) => !pick || pick.includes(r.category)).slice(0, 10)
  return <section className={`panel ${wide ? 'wide' : 'a-journal'}`}><header className="ph"><h2>Live journal</h2><Link to="/logs" className="text-xs text-soft underline hover:text-ink">Search all</Link><div className="seg sm" role="group" aria-label="Show events">{Object.keys(PICK).map((o) => <button type="button" key={o} aria-pressed={only === o} onClick={() => setOnly(o)}>{o}</button>)}</div></header>
    {!list ? <Skeleton /> : list.length ? <ul className="rows">{list.map((r) => { const name = r.player_name as string | null, at = name ? r.message.indexOf(name) : -1; return <li key={r.id}><time title={when(r.at)}>{hhmm(r.at)}</time><JournalTag r={r} /><p title={r.message}>{at >= 0 && r.player_id ? <>{r.message.slice(0, at)}<Link to={`/players/${r.player_id}`}>{name}</Link>{r.message.slice(at + name!.length)}</> : r.message}</p>{r.player_id && <RowActions who={{ id: r.player_id, name: name ?? 'this player' }} />}</li> })}</ul>
      : <Empty icon={PlugsConnected} title={only === 'All' ? 'Nothing has happened yet' : 'Nothing of this kind yet'}>Joins, chat, deaths and staff actions appear here as they happen.</Empty>}</section>
}
type Key = 'name' | 'ping' | 'time'
function Online({ wide }: { wide: boolean }) {
  const list = useTopic<OnlinePlayer[]>('players'), now = useNow(30_000), [by, setBy] = useState<Key>('time'), empty = list?.length === 0, seen = useApi(empty ? '/players?sort=seen' : null).data?.rows.slice(0, 8)
  const rows = useMemo(() => [...(list ?? [])].sort((a, b) => (by === 'name' ? a.name.localeCompare(b.name) : by === 'ping' ? b.ping - a.ping : a.joinedAt - b.joinedAt)), [list, by])
  const Col = ({ k, children }: { k: Key; children: string }) => <button type="button" aria-pressed={by === k} title={`Sort by ${children.toLowerCase()}`} onClick={() => setBy(k)}>{children}<CaretDown weight="bold" aria-hidden /></button>
  const Record = ({ p }: { p: { warns?: number; bans?: number } }) => (p.warns || p.bans ? <span className="tag" data-t={p.bans ? 'bad' : 'warn'} title={[p.warns && `${p.warns} active ${p.warns === 1 ? 'warning' : 'warnings'}`, p.bans && `${p.bans} earlier ${p.bans === 1 ? 'ban' : 'bans'}`].filter(Boolean).join(', ')}><Flag weight="fill" aria-hidden />{p.bans ? `${p.bans} ${p.bans === 1 ? 'ban' : 'bans'}` : p.warns}</span> : null)
  return <section className={`panel ${wide ? 'wide' : 'a-players'}`}><header className="ph"><h2>{empty && seen?.length ? 'Last seen' : 'Online now'}</h2><Link to={empty ? '/players' : '/players?show=online'} className="text-xs text-soft underline hover:text-ink">{list?.length ? `All ${list.length}` : 'All players'}</Link></header>
    {!list || (empty && !seen) ? <Skeleton /> : rows.length ? <><div className="cols"><span>ID</span><Col k="name">Player</Col><Col k="ping">Ping</Col><Col k="time">Here for</Col></div>
      <ul className="rows ppl">{rows.slice(0, 10).map((p) => <li key={p.serverId}><code>{p.serverId}</code><p><Link to={`/players/${p.playerId}`}>{p.name}</Link>{!p.alive && <span className="tag">Down</span>}<Record p={p} /></p><span data-hi={p.ping > 150}>{p.ping} ms</span><span>{short((now - p.joinedAt) / 1000)}</span><RowActions who={{ id: p.playerId, name: p.name }} /></li>)}</ul></>
      : seen?.length ? <ul className="rows">{seen.map((p: any) => <li key={p.id}><p className="flex items-center gap-2"><Link to={`/players/${p.id}`}>{p.name}</Link>{p.ban && <span className="tag" data-t="bad">{p.ban}</span>}</p><time><Time at={p.last_seen_at} /></time><RowActions who={p} online={false} /></li>)}</ul> : <Empty icon={UsersThree} title="Nobody is connected">People show up here the moment they join.</Empty>}</section>
}
function Health() {
  const list = useTopic<ResourceInfo[]>('resources'), s = useStatus(), n = (st: string) => list?.filter((r) => r.state === st).length ?? 0
  const rows = useMemo(() => [...(list ?? [])].sort((a, b) => (b.errors ?? 0) - (a.errors ?? 0) || Number(b.state === 'started') - Number(a.state === 'started') || a.name.localeCompare(b.name)).slice(0, 6), [list])
  return <section className="panel a-res"><header className="ph"><h2>Resources</h2><Link to="/resources" className="text-xs text-soft underline hover:text-ink">All</Link></header>
    <dl className="tally"><div data-t="ok"><dt>Running</dt><dd>{n('started')}</dd></div><div data-t="mute"><dt>Stopped</dt><dd>{n('stopped')}</dd></div><div data-t={n('error') ? 'bad' : 'mute'}><dt>Errored</dt><dd>{n('error')}</dd></div></dl>
    {!list ? <Skeleton /> : <ul className="rows res">{rows.map((r) => <li key={r.name}><span className="dot" data-on={r.state} role="img" aria-label={{ started: 'Running', stopped: 'Stopped', error: 'Errored' }[r.state]} /><p title={r.error ?? r.description}><code>{r.name}</code></p>{r.errors ? <button type="button" className="tag" data-t="bad" title={r.error ?? undefined} onClick={() => go('/resources?show=error')}>{r.errors} {r.errors === 1 ? 'error' : 'errors'}</button> : <span>{r.state === 'started' ? 'fine' : 'off'}</span>}<button type="button" className="ic" disabled={!s?.canType || r.state === 'stopped'} aria-label={`Restart ${r.name}`} title="Restart" onClick={() => api('POST', '/resources', { action: 'restart', name: r.name }).then(() => toast(`Sent: restart ${r.name}`), fail)}><ArrowClockwise aria-hidden /></button></li>)}</ul>}
    <p className="border-t border-line px-3.5 py-2 text-xs text-soft">Errors first. ZexM shows the cost of each resource only in its own launcher.</p></section>
}
