// Watchtower by marksmanx
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, Copy as CopyIcon, DownloadSimple, ListMagnifyingGlass, MapPin, X } from '@phosphor-icons/react'
import { api, clock, download, useApi, useDebounced, useQuery, useTopic, when } from '../lib.ts'
import { Bulk, Button, Chips, Copy, CopyButton, Empty, Loaded, Pager, PickAll, PickOne, PlayerLink, SearchBox, Select, Table, Td, Th, Toolbar, cx, toast, usePicked, useSort, type Tint } from '../ui.tsx'
import { AGE, csv, useFrom } from './Logs.tsx'

interface Log { id: number; at: number; license: string | null; citizen_id: string | null; player_name: string | null; player_id: number | null; resource: string; script: string; category: string; message: string; metadata: Record<string, unknown> | null; x: number | null; y: number | null; z: number | null }
type Facet = { name: string; n: number }
type Facets = { scripts: Facet[]; categories: Facet[]; characters: Facet[] }
const GROUPS: Record<string, [string, Tint | 'mute']> = { money: ['Money', 'ok'], job: ['Jobs', 'info'], gang: ['Gangs', 'info'], currency: ['Currencies', 'ok'], meta: ['Data', 'mute'], player: ['Character', 'mute'], admin: ['Staff', 'warn'] }
const groupOf = (c: string) => c.split('.')[0]!
const label = (g: string) => (Object.hasOwn(GROUPS, g) ? GROUPS[g]![0] : g.charAt(0).toUpperCase() + g.slice(1))
const tone = (c: string) => (/\.(death|delete|remove|laststand)$/.test(c) ? 'bad' : Object.hasOwn(GROUPS, groupOf(c)) ? GROUPS[groupOf(c)]![1] : 'mute')
/** The categories as groups: money.add and money.remove are one button, "Money". */
const groups = (l: Facet[]) => { const m = new Map<string, number>(); for (const { name, n } of l) { const v = name.includes('.') ? `${groupOf(name)}.` : name; m.set(v, (m.get(v) ?? 0) + n) } return [...m].map(([v, n]): [string, string, number] => [v, label(groupOf(v)), n]) }
const exact = (t: number) => `${when(t).replace(/,? \d\d:\d\d$/, '')}, ${clock(t)}`
const NEAR = 100   // metres
const place = (r: Log) => (r.x === null || r.y === null || r.z === null ? '' : [r.x, r.y, r.z].map((n) => n.toFixed(1)).join(', '))
const show = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? v.toLocaleString() : JSON.stringify(v, null, 2))
const asText = (r: Log) => `${exact(r.at)} [${r.category}] ${r.player_name ?? ''}${r.citizen_id ? ` (${r.citizen_id})` : ''} ${r.script}: ${r.message}${place(r) ? ` at ${place(r)}` : ''}`
const stamp = (v: string) => { const t = v ? new Date(v).getTime() : NaN; return Number.isFinite(t) && t >= 0 ? t : 0 }
const COLUMNS = ['time', 'category', 'player_name', 'citizen_id', 'license', 'script', 'message', 'x', 'y', 'z', 'details'], MAX = 5000
const save = (l: Log[]) => download('player-logs.csv', csv(l.map((r) => ({ ...r, time: new Date(r.at).toISOString(), details: r.metadata ? JSON.stringify(r.metadata) : '' })), COLUMNS), 'text/csv')

/** What the scripts of the server wrote with the Watchtower logger. With `id`, only about that player. */
export function PlayerLogs({ id }: { id?: number }) {
  const [text, setText] = useQuery('q'), q = useDebounced(text), [kind, setKind] = useQuery('kind'), [event, setEvent] = useQuery('event'), [script, setScript] = useQuery('script'), [citizen, setCitizen] = useQuery('character'), [near, setNear] = useQuery('near')
  const [age, setAge] = useQuery('age'), [since, setSince] = useQuery('since'), [until, setUntil] = useQuery('until'), [page, setPage] = useQuery('page', '1'), s0 = useSort('time', { category: 'asc', player: 'asc', character: 'asc', script: 'asc' })
  const s = ['time', 'category', 'player', 'character', 'script'].includes(s0.sort) ? s0 : { ...s0, sort: 'time' }, custom = age === 'dates', hours = useFrom(custom ? '' : age), from = custom ? stamp(since) : hours, to = custom ? stamp(until) : 0
  const [open, setOpen] = useState<number | null>(null), [live, setLive] = useState(true)
  const scope = { ...(id === undefined ? {} : { player: String(id) }), ...(from ? { from: String(from) } : {}), ...(to ? { to: String(to) } : {}) }
  const query = (more: Record<string, string>) => `/player-logs?${new URLSearchParams({ ...scope, text: q, category: event || kind, resource: script, citizenId: citizen, near, sort: s.sort, dir: s.dir, ...more })}`
  const f = useApi<{ rows: Log[]; total: number; page: number; pageSize: number }>(query({ page })), facets = useApi<Facets>(`/player-logs/facets?${new URLSearchParams(scope)}`), rows = f.data?.rows ?? [], p = usePicked(rows)
  const any = !!(q || kind || event || script || citizen || near || age), clear = () => { for (const set of [setText, setKind, setEvent, setScript, setCitizen, setNear, setAge, setSince, setUntil]) set('') }

  // New logs move the rows: wait while someone reads one, has chosen some, or is on an older page.
  const count = useTopic<number>('player_logs'), seen = useRef<number | undefined>(undefined), still = !live || open !== null || p.list.length > 0 || page !== '1'
  useEffect(() => { if (count === undefined || still) return; if (seen.current !== undefined && seen.current !== count) { void f.reload(); void facets.reload() } seen.current = count }, [count, still])
  const waiting = seen.current !== undefined && count !== undefined && count > seen.current ? count - seen.current : 0

  const named = (l: Facet[] | undefined, now: string, all: string): [string, string][] => [['', all], ...(l ?? []).map((x): [string, string] => [x.name, `${x.name} (${x.n.toLocaleString()})`]), ...(now && !l?.some((x) => x.name === now) ? [[now, now] as [string, string]] : [])]
  const Only = ({ to: set, value, children, className }: { to: (v: string) => void; value: string; children: ReactNode; className?: string }) => <button type="button" data-filter title={`Only ${value}`} className={cx('text-left hover:text-ink hover:underline', className)} onClick={() => set(value)}>{children}</button>
  const on: [string, () => void][] = [...(event ? [[event, () => setEvent('')] as [string, () => void]] : []), ...(citizen ? [[`Character ${citizen}`, () => setCitizen('')] as [string, () => void]] : []), ...(script ? [[`Script ${script}`, () => setScript('')] as [string, () => void]] : []), ...(near ? [[`Within ${near.split(',')[2]} m of ${near.split(',').slice(0, 2).join(', ')}`, () => setNear('')] as [string, () => void]] : [])]
  const exportAll = async () => { const r = await api<{ rows: Log[]; total: number }>('GET', query({ page: '1', limit: String(MAX) })); save(r.rows); if (r.total > MAX) toast(`Only the first ${MAX.toLocaleString()} of ${r.total.toLocaleString()} logs were exported. Choose shorter dates for the rest.`, 'warn') }
  const cols = id === undefined ? 8 : 7
  return <>
    <Toolbar><SearchBox label={id === undefined ? 'Search messages, players, characters, details' : 'Search messages, characters, details'} value={text} onChange={setText} />
      <Select label="Script" value={script} onChange={setScript} options={named(facets.data?.scripts, script, 'All scripts')} className="max-w-56" />
      {id !== undefined && ((facets.data?.characters.length ?? 0) > 1 || citizen) && <Select label="Character" value={citizen} onChange={setCitizen} options={named(facets.data?.characters, citizen, 'All characters')} />}
      <Select label="Time" value={age} onChange={setAge} options={[...AGE, ['dates', 'Between dates']]} />
      <button type="button" className="tog" role="switch" aria-checked={live} onClick={() => setLive(!live)}><span className="sw" aria-hidden />Live</button><Button icon={DownloadSimple} onClick={exportAll}>Export</Button></Toolbar>
    {custom && <Toolbar><label className="flex items-center gap-2 text-soft">From<input type="datetime-local" className="field w-auto" value={since} onChange={(e) => setSince(e.target.value)} /></label><label className="flex items-center gap-2 text-soft">To<input type="datetime-local" className="field w-auto" value={until} onChange={(e) => setUntil(e.target.value)} /></label></Toolbar>}
    <Toolbar><Chips label="Categories" value={kind} onChange={(v) => { setEvent(''); setKind(v) }} items={groups(facets.data?.categories ?? [])} />{on.map(([t, off]) => <button key={t} type="button" className="chip inline-flex items-center gap-1.5" aria-pressed aria-label={`Remove the filter ${t}`} onClick={off}>{t}<X size={11} weight="bold" aria-hidden /></button>)}
      <span className="ml-auto flex items-center gap-2 text-sm text-soft">{waiting > 0 && <Button small onClick={() => { seen.current = count; setOpen(null); p.clear(); setPage('1'); void f.reload(); void facets.reload() }}>{`${waiting} new`}</Button>}{f.data && <span aria-live="polite">{f.data.total.toLocaleString()} {f.data.total === 1 ? 'log' : 'logs'}</span>}{any && <Button small tone="ghost" onClick={clear}>Clear filters</Button>}</span></Toolbar>
    <Loaded q={f}>{(d) => d.rows.length ? <><Table head={<><PickAll p={p} /><Th k="time" s={s}>Time</Th><Th k="category" s={s}>Category</Th>{id === undefined && <Th k="player" s={s}>Player</Th>}<Th>Message</Th><Th className="hidden xl:table-cell">Position</Th><Th k="character" s={s} className="hidden lg:table-cell">Character</Th><Th k="script" s={s} className="hidden sm:table-cell">Script</Th></>}>{d.rows.map((r) => <Fragment key={r.id}>
      <tr data-on={p.has(r)} className="cursor-pointer" onClick={(e) => { if (!(e.target as HTMLElement).closest('a, input, [data-filter]')) setOpen(open === r.id ? null : r.id) }}><PickOne p={p} row={r} name={`log ${r.id}`} />
        <Td className="whitespace-nowrap text-soft"><time title={exact(r.at)}>{when(r.at)}</time></Td><Td><Only to={setEvent} value={r.category}><span className="tag" data-t={tone(r.category)}>{r.category}</span></Only></Td>
        {id === undefined && <Td className="max-w-48 truncate">{r.player_id ? <PlayerLink id={r.player_id} name={r.player_name} /> : <span className="text-faint">{r.player_name ?? 'None'}</span>}</Td>}
        <Td className="min-w-52 break-words"><button type="button" aria-expanded={open === r.id} className="text-left hover:underline">{r.message}</button></Td>
        <Td className="hidden whitespace-nowrap xl:table-cell">{place(r) && <span data-filter><Copy text={place(r)} /></span>}</Td>
        <Td className="hidden lg:table-cell">{r.citizen_id && <Only to={setCitizen} value={r.citizen_id} className="font-mono text-[0.8rem] text-soft">{r.citizen_id}</Only>}</Td><Td className="hidden sm:table-cell"><Only to={setScript} value={r.script} className="text-soft">{r.script}</Only></Td></tr>
      {open === r.id && <tr><td colSpan={cols} className="border-b border-line bg-well p-4"><Detail r={r} nearby={() => { setOpen(null); setNear(`${r.x!.toFixed(1)},${r.y!.toFixed(1)},${NEAR}`) }} /></td></tr>}</Fragment>)}</Table><Pager total={d.total} pageSize={d.pageSize} page={d.page} onPage={(n) => { setOpen(null); setPage(String(n)) }} /></>
      : <Empty icon={ListMagnifyingGlass} title={any || page !== '1' ? 'Nothing matches' : 'No player logs yet'} action={(any || page !== '1') && <Button onClick={() => { clear(); setPage('1') }}>Clear filters</Button>}>{any ? 'Try fewer words, or other dates.' : 'Your scripts write them with exports.watchtower:Log(source, category, message, details).'}</Empty>}</Loaded>
    <Bulk p={p}><Button icon={CopyIcon} onClick={() => navigator.clipboard.writeText(p.list.map(asText).join('\n')).then(() => toast('Copied.'), () => toast('The browser did not allow copying.', 'bad'))}>Copy</Button><Button icon={DownloadSimple} onClick={() => save(p.list)}>Export</Button></Bulk>
  </>
}

const HIDDEN = new Set(['resource', 'citizenId', 'license', 'old', 'new'])   // shown with the log itself, or as the change
function Detail({ r, nearby }: { r: Log; nearby: () => void }) {
  const m = r.metadata ?? {}, change = 'old' in m || 'new' in m, rest = Object.entries(m).filter(([k]) => !HIDDEN.has(k)), pre = 'font-mono text-[0.8rem] whitespace-pre-wrap break-words'
  const facts: [string, ReactNode][] = [['Time', exact(r.at)], ['Player', r.player_name], ['Character', r.citizen_id], ['License', r.license], ['Position', place(r)], ['Script', r.script], ...(r.resource !== r.script ? [['Logged by', r.resource] as [string, ReactNode]] : [])]
  const list = (title: string, l: [string, ReactNode][]) => l.length > 0 && <div className="min-w-0 flex-1 basis-72"><p className="pb-1.5 text-sm text-faint">{title}</p><dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">{l.filter(([, v]) => v != null && v !== '').map(([k, v]) => <Fragment key={k}><dt className="text-soft">{k}</dt><dd className={pre}>{v}</dd></Fragment>)}</dl></div>
  return <div className="space-y-4">{change && <div className="flex flex-wrap items-center gap-3"><span className="text-sm text-faint">Change</span><span className={cx(pre, 'text-soft')}>{'old' in m ? show(m.old) : 'Nothing'}</span><ArrowRight size={14} aria-label="to" /><span className={cx(pre, 'font-semibold')}>{'new' in m ? show(m.new) : 'Nothing'}</span></div>}
    <div className="flex flex-wrap gap-6">{list('Log', facts)}{list('Details', rest.map(([k, v]) => [k, show(v)]))}</div>
    <div className="flex items-center gap-1 text-sm text-soft"><CopyButton text={JSON.stringify(r, null, 2)} label="Copy as JSON" />Copy as JSON{place(r) && <Button small className="ml-3" icon={MapPin} onClick={nearby}>{`Everything within ${NEAR} m`}</Button>}</div></div>
}
