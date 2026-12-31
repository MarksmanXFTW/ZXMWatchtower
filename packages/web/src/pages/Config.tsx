// Watchtower by marksmanx
import { memo, useEffect, useRef, useState, type RefObject } from 'react'
import { ArrowsClockwise, FloppyDisk, Warning, WarningCircle } from '@phosphor-icons/react'
import { colour, indent } from '../cfg.ts'
import { api, can, setGuard, useApi, useDebounced, useQuery, useStatus } from '../lib.ts'
import { Button, Dialog, Loaded, Notice, Page, Tabs, cx, toast } from '../ui.tsx'

export function Diff({ lines }: { lines: { kind: 'same' | 'add' | 'del'; text: string }[] }) {
  const near = lines.map((_, i) => lines.slice(Math.max(0, i - 2), i + 3).some((l) => l.kind !== 'same')); let gap = false
  return <pre className="overflow-x-auto rounded-control bg-well py-3 font-mono text-[0.8rem] leading-6">{lines.map((l, i) => { if (!near[i]) { if (gap) return null; gap = true; return <div key={i} className="px-4 text-faint">…</div> } gap = false; return <div key={i} className={cx('min-w-fit px-4', l.kind === 'add' ? 'bg-ok/12 text-ok' : l.kind === 'del' ? 'bg-bad/12 text-bad' : 'text-soft')}><span className="mr-3 inline-block w-2 select-none">{l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ''}</span>{l.text || ' '}</div> })}</pre>
}
export function Config() {
  const files = useApi<string[]>('/config'), [name, setName] = useQuery('file', 'server.cfg')
  return <Page title="Config" intro="The server reads these files once, when it starts."><Loaded q={files}>{(l) => l.length ? <div className="space-y-4"><Tabs label="File" value={name} onChange={(n) => { if (confirmLeave()) setName(n) }} items={l.map((f) => [f, f])} /><Editor key={name} name={name} /></div> : <Notice tone="warn">No config file was found in the server folder.</Notice>}</Loaded></Page>
}
let dirtyNow = false
const confirmLeave = () => !dirtyNow || window.confirm('Leave without saving your changes?')
function Editor({ name }: { name: string }) {
  const q = useApi(`/config/${name}`), s = useStatus(), [text, set] = useState<string | null>(null), [review, setReview] = useState<any>(null), [saved, setSaved] = useState(false), value = text ?? q.data?.text ?? '', dirty = text !== null && text !== q.data?.text, slow = useDebounced(value, 500), [problems, setProblems] = useState<any[]>([]), area = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { dirtyNow = dirty; setGuard(dirty ? confirmLeave : null); const f = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault() }; addEventListener('beforeunload', f); return () => { removeEventListener('beforeunload', f); dirtyNow = false; setGuard(null) } }, [dirty])
  useEffect(() => { if (q.data) setProblems(q.data.problems) }, [q.data])
  useEffect(() => { if (!q.data?.editable || text === null) return; let on = true; api('POST', `/config/${name}/check`, { text: slow }).then((r) => on && setProblems(r.problems), () => {}); return () => { on = false } }, [slow])
  const bad = new Map(problems.map((p) => [p.line, p.level])), errors = problems.filter((p) => p.level === 'error')
  const jump = (n: number) => { const a = area.current!, at = value.split('\n').slice(0, n - 1).join('\n').length + (n > 1 ? 1 : 0); a.focus(); a.setSelectionRange(at, at + (value.split('\n')[n - 1]?.length ?? 0)); a.scrollTop = Math.max(0, (n - 6) * 22) }
  return <Loaded q={q}>{(d) => <div className="space-y-4">
    {!d.editable && <Notice>You can read this file. Passwords and keys are hidden.</Notice>}
    {saved && !dirty && s?.state === 'running' && <Notice tone="warn" action={can('server.control') && s.managed && <Button small icon={ArrowsClockwise} onClick={() => api('POST', '/server/restart').then(() => setSaved(false))}>Restart now</Button>}>Saved. The server uses the new version after a restart.</Notice>}
    <Code name={name} value={value} set={set} readOnly={!d.editable} area={area} bad={bad} save={() => { if (dirty && !errors.length) document.getElementById('review')?.click() }} />
    {problems.length > 0 && <ul className="space-y-1">{problems.slice(0, 8).map((p, i) => <li key={i}><button type="button" onClick={() => jump(p.line)} className="flex items-center gap-2.5 rounded-control px-2 py-1 text-left hover:bg-surface">{p.level === 'error' ? <WarningCircle size={17} weight="fill" className="text-bad" /> : <Warning size={17} weight="fill" className="text-warn" />}<span className="text-faint">Line {p.line}</span>{p.message}</button></li>)}{problems.length > 8 && <li className="px-2 text-faint">and {problems.length - 8} more</li>}</ul>}
    {d.editable && <div className="flex flex-wrap items-center justify-end gap-3"><span className="mr-auto text-sm text-soft">{dirty ? 'Unsaved changes' : 'Tab indents. Press Esc, then Tab, to leave the editor.'}</span><Button tone="ghost" disabled={!dirty} onClick={() => set(null)}>Undo all</Button><Button id="review" tone="primary" arrow disabled={!dirty} why={errors.length > 0 && 'Fix the errors first.'} onClick={async () => setReview((await api('POST', `/config/${name}/check`, { text: value })).diff)}>Review and save</Button></div>}
    <Dialog wide open={!!review} onClose={() => setReview(null)} title={`Changes to ${name}`} footer={<><Button tone="ghost" onClick={() => setReview(null)}>Keep editing</Button><Button tone="primary" icon={FloppyDisk} onClick={async () => { await api('PUT', `/config/${name}`, { text: value, version: d.version }); await q.reload(); set(null); setReview(null); setSaved(true); toast('Saved. A backup of the old version was made.') }}>Save</Button></>}>{review && <Diff lines={review} />}</Dialog>
  </div>}</Loaded>
}
const Line = memo(({ text }: { text: string }) => <>{colour(text).map(([k, s], i) => (k === 'plain' ? s : <span key={i} className={`c-${k}`}>{s}</span>))}</>)
/** A normal text field, so that undo, selection and screen readers work as everywhere, over a coloured copy of its text. */
function Code({ name, value, set, readOnly, area, bad, save }: { name: string; value: string; set: (v: string) => void; readOnly: boolean; area: RefObject<HTMLTextAreaElement | null>; bad: Map<number, string>; save: () => void }) {
  const gut = useRef<HTMLDivElement>(null), paint = useRef<HTMLDivElement>(null), free = useRef(false), [here, setHere] = useState(0), lines = value.split('\n')
  const look = () => { const e = area.current; if (e) setHere(e.value.slice(0, e.selectionDirection === 'backward' ? e.selectionStart : e.selectionEnd).split('\n').length - 1) }
  useEffect(() => { const f = () => { if (document.activeElement === area.current) look() }; document.addEventListener('selectionchange', f); return () => document.removeEventListener('selectionchange', f) }, [])
  /** Written as if typed, so that Ctrl+Z takes it back. */
  const write = (from: number, to: number, put: string) => { const e = area.current!; e.setSelectionRange(from, to); if (!(put ? document.execCommand('insertText', false, put) : document.execCommand('delete'))) { e.setRangeText(put, from, to, 'end'); set(e.value) } }
  const key = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const t = e.currentTarget, from = t.selectionStart, to = t.selectionEnd
    if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); return save() }
    if (e.key === 'Escape') { free.current = true; return }
    if (e.key === 'Tab' && !readOnly && !free.current && !e.ctrlKey && !e.altKey) {
      e.preventDefault()
      if (!e.shiftKey && !t.value.slice(from, to).includes('\n')) return write(from, to, '  ')
      const r = indent(t.value, from, to, e.shiftKey); if (r.put !== t.value.slice(r.start, r.end)) { write(r.start, r.end, r.put); t.setSelectionRange(r.from, r.to) }
    } else if (e.key === 'Enter' && !readOnly && !e.ctrlKey && !e.nativeEvent.isComposing) {
      const pad = /^[ \t]*/.exec(t.value.slice(t.value.lastIndexOf('\n', from - 1) + 1, from))![0]; if (pad) { e.preventDefault(); write(from, to, `\n${pad}`) }
    }
    if (e.key !== 'Shift') free.current = false
  }
  return <div className="panel code"><div ref={gut} aria-hidden className="gut">{lines.map((_, i) => <div key={i} data-here={here === i || undefined} data-p={bad.get(i + 1)}>{i + 1}</div>)}<div className="h-10" /></div>
    <div className="pane"><div ref={paint} aria-hidden className="paint">{lines.map((l, i) => <div key={i} data-here={here === i || undefined}><Line text={l} /></div>)}</div>
      <textarea ref={area} aria-label={name} spellCheck={false} autoCapitalize="off" autoCorrect="off" wrap="off" readOnly={readOnly} value={value} onChange={(e) => { set(e.target.value); look() }} onSelect={look} onKeyDown={key} onBlur={() => { free.current = false }}
        onScroll={(e) => { const { scrollTop: y, scrollLeft: x } = e.currentTarget; gut.current!.scrollTop = y; paint.current!.style.transform = `translate(${-x}px, ${-y}px)` }} /></div></div>
}
