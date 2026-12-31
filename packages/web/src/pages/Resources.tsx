// Watchtower by marksmanx
import { useMemo, useState } from 'react'
import { ArrowClockwise, ArrowsClockwise, Play, PuzzlePiece, Stop } from '@phosphor-icons/react'
import type { ResourceInfo } from '@watchtower/protocol'
import { api, useQuery, useStatus, useTopic } from '../lib.ts'
import { Badge, Bulk, Button, Chips, Confirm, Empty, IconButton, Notice, Page, PickAll, PickOne, SearchBox, Select, Skeleton, Table, Td, Th, Toolbar, toast, usePicked, useSort } from '../ui.tsx'

type Row = ResourceInfo & { id: string }
const RANK = { error: 0, started: 1, stopped: 2 }
export function Resources() {
  const list = useTopic<ResourceInfo[]>('resources'), s = useStatus(), [find, setFind] = useQuery('q'), [show, setShow] = useQuery('show'), [group, setGroup] = useQuery('group'), o = useSort('state', { state: 'asc', name: 'asc', group: 'asc' }), [open, setOpen] = useState<string | null>(null), [stop, setStop] = useState(false)
  const rows = useMemo<Row[]>(() => {
    const on = show ? show.split(',') : [], q = find.toLowerCase(), sign = o.dir === 'asc' ? 1 : -1
    return (list ?? []).filter((r) => (!on.length || on.includes(r.state)) && (!group || (r.group || '-') === group) && `${r.name} ${r.description}`.toLowerCase().includes(q)).map((r) => ({ ...r, id: r.name }))
      .sort((a, b) => sign * (o.sort === 'state' ? RANK[a.state] - RANK[b.state] : o.sort === 'errors' ? (a.errors ?? 0) - (b.errors ?? 0) : o.sort === 'group' ? a.group.localeCompare(b.group) : a.name.localeCompare(b.name)) || a.name.localeCompare(b.name))
  }, [list, find, show, group, o.sort, o.dir])
  const p = usePicked(rows), n = (st: string) => list?.filter((r) => r.state === st).length, groups = [...new Set((list ?? []).map((r) => r.group || '-'))].sort(), off = !s?.canType, why = off && 'The server must be started by Watchtower.'
  const run = (action: string, names: string[]) => api('POST', '/resources', action === 'refresh' ? { action } : { action, names }).then(() => toast(action === 'refresh' ? 'The server looked for new resources.' : `Sent: ${action} ${names.length === 1 ? names[0] : `${names.length} resources`}`))
  const all = (action: string) => run(action, p.list.map((r) => r.name)).then(p.clear)
  return <Page title="Resources" actions={<Button icon={ArrowsClockwise} why={why} onClick={() => run('refresh', [])}>Look for new ones</Button>}>
    {s && off && <Notice>Starting and stopping resources needs a server that Watchtower started.</Notice>}
    <section className="panel overflow-clip"><Toolbar><SearchBox label="Search resources" value={find} onChange={setFind} /><Chips label="States" value={show} onChange={setShow} items={[['started', 'Running', n('started')], ['stopped', 'Stopped', n('stopped')], ['error', 'Errored', n('error')]]} />{groups.length > 1 && <Select label="Group" value={group} onChange={setGroup} options={[['', 'Every group'], ...groups.map((g): [string, string] => [g, g === '-' ? 'No group' : g])]} />}</Toolbar>
      {!list ? <Skeleton /> : rows.length ? <Table head={<><PickAll p={p} /><Th k="name" s={o}>Resource</Th><Th k="state" s={o}>State</Th><Th k="errors" s={o}>Errors</Th><Th k="group" s={o} className="hidden md:table-cell">Group</Th><Th className="hidden lg:table-cell">Description</Th><Th className="text-right">Actions</Th></>}>{rows.flatMap((r) => [
        <tr key={r.name} data-on={p.has(r)}><PickOne p={p} row={r} name={r.name} /><Td><span className="font-mono text-[12.5px] font-medium">{r.name}</span>{r.version && <span className="ml-2 text-xs text-faint">{r.version}</span>}</Td><Td>{r.state === 'started' ? <Badge tone="ok">Running</Badge> : r.state === 'error' ? <Badge tone="bad">Errored</Badge> : <Badge>Stopped</Badge>}</Td><Td>{r.errors ? <button type="button" aria-expanded={open === r.name} className="font-medium text-bad underline" onClick={() => setOpen(open === r.name ? null : r.name)}>{r.errors}</button> : <span className="text-faint">0</span>}</Td><Td className="hidden text-soft md:table-cell">{r.group}</Td><Td className="hidden max-w-96 truncate text-soft lg:table-cell">{r.description}</Td>
          <Td><div className="flex justify-end">{r.state === 'stopped' ? <IconButton icon={Play} label={`Start ${r.name}`} disabled={off} onClick={() => run('start', [r.name])} /> : <><IconButton icon={ArrowClockwise} label={`Restart ${r.name}`} disabled={off} onClick={() => run('restart', [r.name])} /><IconButton icon={Stop} label={`Stop ${r.name}`} danger disabled={off || r.name === 'watchtower'} onClick={() => run('stop', [r.name])} /></>}</div></Td></tr>,
        open === r.name && r.error && <tr key={`${r.name}x`}><td colSpan={7} className="border-b border-line bg-well px-4 py-2.5"><p className="font-mono text-[12.5px] break-words text-bad">{r.error}</p><p className="mt-1 text-sm text-soft">The last error since it started. The console has the full trace.</p></td></tr>])}</Table> : <Empty icon={PuzzlePiece} title="No resource matches" />}
      <Bulk p={p}><Button icon={Play} why={why} onClick={() => all('start')}>Start</Button><Button icon={ArrowClockwise} why={why} onClick={() => all('restart')}>Restart {String(p.list.length)}</Button><Button icon={Stop} tone="danger" why={why || (p.list.some((r) => r.name === 'watchtower') && 'Watchtower needs its own resource.')} onClick={() => setStop(true)}>Stop {String(p.list.length)}</Button></Bulk></section>
    <Confirm open={stop} onClose={() => setStop(false)} title={`Stop ${p.list.length} ${p.list.length === 1 ? 'resource' : 'resources'}?`} action="Stop" run={() => all('stop')}><p>{p.list.map((r) => r.name).join(', ')}. What they do in the game ends until you start them again.</p></Confirm>
  </Page>
}
