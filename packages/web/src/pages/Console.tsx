// Watchtower by marksmanx
import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowDown, ArrowLineDown, Broom, CaretRight, Copy, DownloadSimple, MagnifyingGlass, PencilSimple, TextAlignLeft, type Icon } from '@phosphor-icons/react'
import type { ConsoleLine, ResourceInfo } from '@watchtower/protocol'
import { can, clock, download, runCommand, store, useStatus, useTopic } from '../lib.ts'
import { Button, Dialog, Field, Page, Skeleton, toast } from '../ui.tsx'
import { groupOf, pieces, plain, searcher, type Group, type TermLine } from '../terminal.ts'

const GROUPS: [Group | 'all', string][] = [['all', 'All'], ['error', 'Errors'], ['warn', 'Warnings'], ['script', 'Scripts'], ['chat', 'Chat'], ['system', 'System']]
const DRAWN = 1200
/** Commands ZexM knows, with what they do. */
const COMMANDS: [string, string][] = [['add_ace', 'Give a right to a group'], ['add_principal', 'Put someone in a group'], ['ensure', 'Start a resource, or restart it'], ['exec', 'Run a .cfg file'], ['players', 'List connected players'], ['quit', 'Stop the server'], ['refresh', 'Look for new resources'], ['remove_ace', 'Take a right from a group'], ['remove_principal', 'Take someone out of a group'], ['resmon', 'Measure resources, in the ZexM launcher'], ['resources', 'List resources'], ['restart', 'Restart a resource'], ['say', 'Write to everyone in the chat'], ['set', 'Change a setting'], ['sets', 'Change a public setting'], ['setr', 'Change a setting players receive'], ['start', 'Start a resource'], ['status', 'Same as players'], ['stop', 'Stop a resource']]
const text = (l: TermLine) => `${clock(l.at)} ${l.source === '>' ? '> ' : `[${l.source}] `}${plain(l.text)}`

export function Console() {
  const live = useTopic<ConsoleLine[]>('console'), s = useStatus(), resources = useTopic<ResourceInfo[]>(can('resources.control') ? 'resources' : null), key = resources?.map((r) => r.name).join() ?? ''
  const names = useMemo(() => new Set(key ? key.split(',') : []), [key])
  const [group, setGroup] = useState<Group | 'all'>('all'), [q, setQ] = useState(''), [regex, setRegex] = useState(false), [wrap, setWrap] = useState(store.get('wrap') !== '0'), [stick, setStick] = useState(true), [from, setFrom] = useState(0), box = useRef<HTMLDivElement>(null)
  const { re, error } = useMemo(() => searcher(q, regex), [q, regex]), seen = useMemo(() => new WeakMap<object, Group>(), [names])
  const all = useMemo(() => (live ?? []).filter((l) => l.seq >= from).map((l) => { let g = seen.get(l); if (!g) seen.set(l, g = groupOf(l, names)); return { l, g } }), [live, from, seen])
  const counts = useMemo(() => { const c: Record<string, number> = { all: all.length }; for (const x of all) c[x.g] = (c[x.g] ?? 0) + 1; return c }, [all])
  const match = useMemo(() => all.filter((x) => (group === 'all' || x.g === group) && (!re || (re.lastIndex = 0, re.test(plain(x.l.text))))), [all, group, re]), shown = match.slice(-DRAWN)
  useEffect(() => { if (stick && box.current) box.current.scrollTop = box.current.scrollHeight }, [shown.at(-1)?.l.seq, shown.length, stick, wrap])
  const copy = async () => { const sel = getSelection(), inside = sel && box.current?.contains(sel.anchorNode) ? sel.toString() : '', t = inside.trim() ? inside : match.map((x) => text(x.l)).join('\n'); try { await navigator.clipboard.writeText(t); toast(inside.trim() ? 'Selection copied.' : `${match.length} lines copied.`) } catch { toast('The browser did not allow copying.', 'bad') } }
  const Tool = ({ on, act, label, icon: I }: { on?: boolean; act: () => unknown; label: string; icon: Icon }) => <button type="button" className="ic" aria-pressed={on} aria-label={label} title={label} onClick={() => void act()}><I weight={on ? 'bold' : 'regular'} aria-hidden /></button>
  const why = s?.canType ? null : s?.state === 'running' ? (s.managed ? 'Restart the server from Watchtower to type commands here.' : 'The launcher started this server, so Watchtower cannot type here.') : 'Start the server to type commands.'
  return <Page title="Console" quiet><section className="panel term" aria-label="Console">
    <div className="term-bar">
      <div className="seg" role="group" aria-label="Show">{GROUPS.map(([g, label]) => <button type="button" key={g} aria-pressed={group === g} data-g={g} onClick={() => setGroup(g)}>{label}<b>{counts[g] ?? 0}</b></button>)}</div>
      <label className="find"><MagnifyingGlass aria-hidden /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={regex ? 'Search with an expression' : 'Search'} aria-label="Search the console" aria-invalid={!!error} spellCheck={false} /><button type="button" aria-pressed={regex} aria-label="Regular expression" title="Regular expression" onClick={() => setRegex(!regex)}>.*</button></label>
      <div className="tools"><Tool on={stick} act={() => setStick(!stick)} label="Follow new lines" icon={ArrowLineDown} /><Tool on={wrap} act={() => { store.set('wrap', wrap ? '0' : '1'); setWrap(!wrap) }} label="Wrap long lines" icon={TextAlignLeft} /><i />
        <Tool act={copy} label="Copy the selection, or all shown lines" icon={Copy} /><Tool act={() => download(`console-${new Date().toISOString().slice(0, 16).replace(':', '-')}.log`, match.map((x) => `${new Date(x.l.at).toISOString()} [${x.l.level}] ${text(x.l).slice(9)}`).join('\n'))} label="Download as .log" icon={DownloadSimple} /><Tool act={() => setFrom((live?.at(-1)?.seq ?? 0) + 1)} label="Clear the view" icon={Broom} /></div>
    </div>
    {error && <p className="term-err" role="alert">This expression is not valid: {error}</p>}
    <div className="term-out">
      <div ref={box} role="log" aria-label="Console output" aria-live="off" tabIndex={0} data-wrap={wrap} onScroll={(e) => { const b = e.currentTarget, end = b.scrollHeight - b.scrollTop - b.clientHeight < 30; if (end !== stick) setStick(end) }}>
        {!live ? <Skeleton /> : <>{match.length > DRAWN && <p className="none">The last {DRAWN} of {match.length} lines are shown. The download has all of them.</p>}{shown.map(({ l, g }) => <Line key={l.seq} l={l} g={g} names={names} re={re} />)}
          {!shown.length && <p className="none">{all.length ? 'No line matches this filter.' : from ? 'The view is clear. New lines appear here.' : 'The console is empty. Start the server to see its output.'}</p>}</>}
      </div>
      {!stick && <Button className="latest" icon={ArrowDown} onClick={() => setStick(true)}>Latest</Button>}
    </div>
    {can('console.write') && <Prompt names={names} why={why} onSent={() => setStick(true)} />}
  </section></Page>
}
const TAGS = ['info', 'warn', 'error', 'ok', 'chat', 'res']
const Line = memo(function Line({ l, g, names, re }: { l: TermLine; g: Group; names: Set<string>; re: RegExp | null }) {
  const parts = pieces(l.text, names, re), own = l.source !== '>' && names.has(l.source) && !parts.some((p) => p.kind === 'res' && p.text.includes(l.source))
  return <div className="ln" data-g={l.source === '>' ? 'you' : g}><time>{clock(l.at)}</time><span className="tx">{l.source === '>' && <CaretRight weight="bold" aria-label="You typed" />}{own && <><span className="k k-res">{l.source}</span> </>}{parts.map((p, i) => <span key={i} className={p.kind && !p.fg ? `k k-${p.kind}` : undefined} data-hit={p.hit || undefined} style={p.fg || p.bg || p.bold || p.dim || p.italic || p.under ? { color: p.fg, background: p.bg, fontWeight: p.bold ? 700 : undefined, opacity: p.dim ? 0.75 : undefined, fontStyle: p.italic ? 'italic' : undefined, textDecoration: p.under ? 'underline' : undefined } : undefined}>{TAGS.includes(p.kind ?? '') ? p.text.replace(/^\[|\]$/g, '') : p.text}</span>)}</span></div>
})

const saved = <T,>(k: string, or: T): T => { try { return JSON.parse(store.get(k) ?? '') ?? or } catch { return or } }
const PRESETS = ['status', 'resources', 'refresh', 'say Restart in 10 minutes']
function Prompt({ names, why, onSent }: { names: Set<string>; why: string | null; onSent: () => void }) {
  const [v, set] = useState(''), [past, setPast] = useState<string[]>(() => saved('history', [])), [presets, setPresets] = useState<string[]>(() => saved('presets', PRESETS)), [edit, setEdit] = useState(false), [at, setAt] = useState(-1), [sel, setSel] = useState(0), [open, setOpen] = useState(false), ref = useRef<HTMLInputElement>(null)
  const w = v.split(' '), opts: [string, string][] = !open || !v ? [] : (w.length === 1 ? COMMANDS.filter(([c]) => c.startsWith(v.toLowerCase()) && c !== v) : w.length === 2 && ['ensure', 'start', 'stop', 'restart'].includes(w[0]!) ? [...names].filter((n) => n.startsWith(w[1]!) && n !== w[1]).map((n): [string, string] => [n, 'Resource']) : []).slice(0, 8)
  const take = (o: string) => { set([...w.slice(0, -1), o].join(' ') + (w.length === 1 ? ' ' : '')); setSel(0); ref.current?.focus() }
  const send = async (c = v.trim()) => { if (!c || why) return; try { await runCommand(c); const h = [c, ...past.filter((x) => x !== c)].slice(0, 100); setPast(h); store.set('history', JSON.stringify(h)); set(''); setAt(-1); setOpen(false); onSent() } catch (e: any) { toast(e.message, 'bad') } }
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Tab' && !e.shiftKey && opts.length) { e.preventDefault(); take(opts[sel]?.[0] ?? opts[0]![0]) }
    else if (e.key === 'Escape' && opts.length) { e.preventDefault(); setOpen(false) }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { const d = e.key === 'ArrowUp' ? -1 : 1; e.preventDefault(); if (opts.length) setSel((sel + d + opts.length) % opts.length); else { const n = Math.max(-1, Math.min(past.length - 1, at - d)); setAt(n); set(n < 0 ? '' : past[n]!); setOpen(false) } }
  }
  return <div className="prompt">
    {opts.length > 0 && <ul className="opts" role="listbox" id="cmd-opts" aria-label="Suggestions">{opts.map(([o, help], i) => <li key={o} role="option" id={`cmd${i}`} aria-selected={i === sel} onMouseDown={(e) => { e.preventDefault(); take(o) }}><code>{o}</code><span>{help}</span>{i === sel && <kbd>Tab</kbd>}</li>)}</ul>}
    <form onSubmit={(e) => { e.preventDefault(); void send() }}><CaretRight weight="bold" aria-hidden /><input ref={ref} type="text" role="combobox" aria-expanded={opts.length > 0} aria-controls="cmd-opts" aria-activedescendant={opts.length ? `cmd${sel}` : undefined} aria-label="Console command" value={v} disabled={!!why} placeholder={why ?? 'Type a command. Tab completes, Up brings back earlier ones'} spellCheck={false} autoComplete="off" autoCapitalize="off" onKeyDown={key} onBlur={() => setOpen(false)} onChange={(e) => { set(e.target.value); setOpen(true); setSel(0); setAt(-1) }} /><Button type="submit" tone="primary" disabled={!!why || !v.trim()}>Run</Button></form>
    <div className="presets" role="group" aria-label="Ready-made commands">{presets.map((p) => <button type="button" key={p} disabled={!!why} onClick={() => void send(p)}>{p}</button>)}<span className="ml-auto"><button type="button" className="ic" aria-label="Change the ready-made commands" title="Change the ready-made commands" onClick={() => setEdit(true)}><PencilSimple aria-hidden /></button></span></div>
    <Dialog open={edit} onClose={() => setEdit(false)} title="Ready-made commands"><Presets value={presets} save={(p) => { setPresets(p); store.set('presets', JSON.stringify(p)); setEdit(false) }} /></Dialog>
  </div>
}
function Presets({ value, save }: { value: string[]; save: (p: string[]) => void }) {
  const [t, set] = useState(value.join('\n'))
  return <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save([...new Set(t.split('\n').map((x) => x.trim()).filter(Boolean))].slice(0, 12)) }}><Field label="One command per line" help="Kept in this browser. One click runs a command at once.">{(x) => <textarea {...x} data-first className="field min-h-36 font-mono" value={t} onChange={(e) => set(e.target.value)} />}</Field><div className="flex justify-between gap-2"><Button tone="ghost" onClick={() => set(PRESETS.join('\n'))}>Use the defaults</Button><Button type="submit" tone="primary">Save</Button></div></form>
}
