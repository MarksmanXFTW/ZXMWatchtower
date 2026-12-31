// Watchtower by marksmanx
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { ArrowRight, CaretDown, CaretUp, Check, CheckCircle, Copy as CopyIcon, Info, MagnifyingGlass, Warning, WarningCircle, X, type Icon } from '@phosphor-icons/react'
import { ago, go, usePath, useNow, useQuery, when } from './lib.ts'

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

type Tone = 'primary' | 'plain' | 'danger' | 'ghost' | 'amber' | 'rose'
const TONES: Record<Tone, string> = {
  primary: 'bg-accent text-canvas font-semibold hover:bg-accent-hi active:bg-accent',
  plain: 'bg-raised border border-edge text-ink font-medium hover:bg-lift hover:border-rim active:bg-raised',
  danger: 'bg-raised border border-edge text-bad font-medium hover:bg-danger hover:text-white hover:border-transparent active:bg-danger-hi in-[dialog]:bg-danger in-[dialog]:text-white in-[dialog]:border-transparent in-[dialog]:hover:bg-danger-hi',
  amber: 'bg-warn/10 border border-warn/35 text-warn font-medium hover:bg-warn/20 hover:border-warn/60 active:bg-warn/10',
  rose: 'bg-bad/10 border border-bad/35 text-bad font-medium hover:bg-danger hover:border-transparent hover:text-white active:bg-danger-hi',
  ghost: 'text-soft font-medium hover:bg-raised hover:text-ink',
}
interface BtnProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> { tone?: Tone; icon?: Icon; arrow?: boolean; small?: boolean; large?: boolean; busy?: boolean; why?: string | false; onClick?: () => unknown }
/** Shows a waiting state while its action runs. `why` turns it off and says the reason. */
export function Button({ tone = 'plain', icon: I, arrow, small, large, busy, why, onClick, children, className, disabled, type = 'button', ...p }: BtnProps) {
  const [wait, set] = useState(false), w = wait || busy, alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const click = async () => { if (!onClick || w) return; const r = onClick(); if (r instanceof Promise) { set(true); try { await r } catch (e: any) { toast(e.message, 'bad') } finally { if (alive.current) set(false) } } }
  return (
    <button type={type} disabled={disabled || w || !!why} title={why || undefined} aria-busy={w || undefined} onClick={onClick ? click : undefined}
      className={cx('inline-flex shrink-0 items-center justify-center gap-1.5 rounded-control whitespace-nowrap transition-colors duration-150 disabled:opacity-50', small ? 'h-7 px-2.5 text-sm' : large ? 'h-10 gap-2 px-3.5 text-[14px]' : 'h-8 px-3', TONES[tone], className)} {...p}>
      {w ? <span className="size-3.5 rounded-full border-2 border-current border-t-transparent animate-spin" /> : I && <I size={large ? 18 : 15} weight="bold" />}
      {children}
      {arrow && !w && <ArrowRight size={14} weight="bold" />}
    </button>
  )
}
export function IconButton({ icon: I, label, onClick, danger, disabled, active }: { icon: Icon; label: string; onClick?: () => unknown; danger?: boolean; disabled?: boolean; active?: boolean }) {
  return <button type="button" aria-label={label} title={label} aria-pressed={active} disabled={disabled} onClick={() => { const r = onClick?.(); if (r instanceof Promise) r.catch((e) => toast(e.message, 'bad')) }} data-bad={danger || undefined} className="ic"><I size={16} weight={active ? 'fill' : 'regular'} /></button>
}

/** A security camera on a small plate of glass. Drawn here, so that no browser keeps an old picture. */
export const Logo = () => <span className="logo" aria-hidden><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M16.75 12h3.632a1 1 0 0 1 .894 1.447l-2.034 4.069a1 1 0 0 1-1.708.134l-2.124-2.97" /><path d="M17.106 9.053a1 1 0 0 1 .447 1.341l-3.106 6.211a1 1 0 0 1-1.342.447L3.61 12.3a2.92 2.92 0 0 1-1.3-3.91L3.69 5.6a2.92 2.92 0 0 1 3.92-1.3z" /><path d="M2 19h3.76a2 2 0 0 0 1.8-1.1L9 15" /><path d="M2 21v-4" /><path d="M7 9h.01" /></svg></span>
/** Copies, then shows a check mark for a moment. */
export function CopyButton({ text, label, disabled }: { text: string; label: string; disabled?: boolean }) {
  const [ok, set] = useState(false); useEffect(() => { if (!ok) return; const t = setTimeout(() => set(false), 1600); return () => clearTimeout(t) }, [ok])
  return <button type="button" className="ic" aria-label={ok ? 'Copied' : label} title={ok ? 'Copied' : label} disabled={disabled} data-ok={ok || undefined} onClick={() => navigator.clipboard.writeText(text).then(() => set(true), () => toast('The browser did not allow copying.', 'bad'))}>{ok ? <Check size={16} weight="bold" /> : <CopyIcon size={16} />}</button>
}

export function Link({ to, children, className, ...p }: { to: string; children: ReactNode; className?: string; title?: string; 'aria-current'?: 'page' }) {
  return <a href={to} className={className} {...p} onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return; e.preventDefault(); go(to) }}>{children}</a>
}

/** `quiet` keeps the heading for screen readers only: the page already says what it is. */
export function Page({ title, actions, children, intro, quiet }: { title: string; actions?: ReactNode; children: ReactNode; intro?: string; quiet?: boolean }) {
  useEffect(() => { document.title = `${title} · Watchtower` }, [title])
  if (quiet) return <><h1 className="sr-only">{title}</h1>{children}</>
  return <div className="space-y-3"><header className="flex min-h-8 flex-wrap items-center justify-between gap-x-6 gap-y-3 px-1"><div><h1 className="title text-xl">{title}</h1>{intro && <p className="mt-1 max-w-[72ch] text-soft">{intro}</p>}</div>{actions && <div className="flex flex-wrap gap-2">{actions}</div>}</header>{children}</div>
}
export function Panel({ title, actions, children, className, flush }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return <section className={cx('panel min-w-0', !flush && 'p-4', className)}>{(title || actions) && <div className={cx('flex min-h-8 flex-wrap items-center justify-between gap-3', flush ? 'border-b border-line px-4 py-1.5' : 'pb-3')}><h2 className="font-semibold text-ink">{title}</h2>{actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}</div>}{children}</section>
}

const TINT = { ok: 'bg-ok/12 text-ok', warn: 'bg-warn/12 text-warn', bad: 'bg-bad/12 text-bad', info: 'bg-info/12 text-info', none: 'bg-raised text-soft' }
export type Tint = keyof typeof TINT
export function Badge({ tone = 'none', icon: I, children, title }: { tone?: Tint; icon?: Icon; children: ReactNode; title?: string }) { return <span title={title} className={cx('inline-flex h-5 items-center align-middle gap-1.5 rounded-chip px-1.5 text-xs font-semibold whitespace-nowrap', TINT[tone])}>{I && <I size={13} weight="bold" />}{children}</span> }
export function Notice({ tone = 'info', children, action }: { tone?: 'info' | 'warn' | 'bad' | 'ok'; children: ReactNode; action?: ReactNode }) {
  const I = { info: Info, warn: Warning, bad: WarningCircle, ok: CheckCircle }[tone]
  return <div role={tone === 'bad' ? 'alert' : 'status'} className={cx('flex flex-wrap items-center gap-3 rounded-control border px-3.5 py-2.5', { info: 'bg-info/8 border-info/25', warn: 'bg-warn/8 border-warn/25', bad: 'bg-bad/8 border-bad/25', ok: 'bg-ok/8 border-ok/25' }[tone])}><I size={17} weight="fill" className={cx('shrink-0', { info: 'text-info', warn: 'text-warn', bad: 'text-bad', ok: 'text-ok' }[tone])} /><div className="min-w-0 flex-1 basis-64 text-ink">{children}</div>{action}</div>
}
export function Empty({ icon: I, title, children, action }: { icon: Icon; title: string; children?: ReactNode; action?: ReactNode }) { return <div className="flex flex-col items-center px-4 py-10 text-center"><I size={26} className="text-faint" /><p className="mt-3 font-semibold">{title}</p>{children && <p className="mt-1.5 max-w-[46ch] text-soft">{children}</p>}{action && <div className="mt-4">{action}</div>}</div> }
export const Skeleton = ({ rows = 5 }: { rows?: number }) => <div role="status" aria-label="Loading" className="space-y-3 p-4">{Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton h-7" style={{ width: `${92 - ((i * 17) % 38)}%` }} />)}</div>
export function Loaded<T>({ q, children, rows }: { q: { data?: T; error?: string; reload: () => unknown }; children: (d: T) => ReactNode; rows?: number }) {
  if (q.data !== undefined) return <>{children(q.data)}</>
  if (q.error) return <div className="p-4"><Notice tone="bad" action={<Button small onClick={q.reload}>Try again</Button>}>{q.error}</Notice></div>
  return <Skeleton rows={rows} />
}

export function Field({ label, help, error, children }: { label: string; help?: ReactNode; error?: string | null; children: (p: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }) => ReactNode }) {
  const id = useId(); return <div className="space-y-1.5"><label htmlFor={id} className="block text-sm font-medium text-soft">{label}</label>{children({ id, 'aria-describedby': help || error ? `${id}h` : undefined, 'aria-invalid': !!error || undefined })}{(error || help) && <p id={`${id}h`} className={cx('text-sm', error ? 'text-bad' : 'text-faint')}>{error || help}</p>}</div>
}
export function Select({ value, onChange, options, label, id, className }: { value: string; onChange: (v: string) => void; options: [string, string][]; label?: string; id?: string; className?: string }) {
  return <span className={cx('relative inline-block', className)}><select id={id} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="field appearance-none pr-8 [&>option]:bg-surface">{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select><CaretDown size={12} weight="bold" className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-faint" /></span>
}
export function Switch({ on, onChange, label, help, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; help?: ReactNode; disabled?: boolean }) {
  const id = useId()
  return <div className="flex items-start justify-between gap-3 py-2.5"><div><label htmlFor={id} className="font-medium">{label}</label>{help && <p className="mt-0.5 max-w-[62ch] text-sm text-faint">{help}</p>}</div>
    <button id={id} type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} className="sw mt-1 disabled:opacity-50" /></div>
}
export function Tabs<T extends string>({ value, onChange, items, label }: { value: T; onChange: (v: T) => void; items: [T, string, (number | null)?][]; label: string }) {
  return <div role="tablist" aria-label={label} className="seg w-fit">{items.map(([v, l, n], i) => <button key={v} role="tab" type="button" aria-selected={v === value} tabIndex={v === value ? 0 : -1} onClick={() => onChange(v)}
    onKeyDown={(e) => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (!d) return; const j = (i + d + items.length) % items.length; onChange(items[j]![0]); (e.currentTarget.parentElement!.children[j] as HTMLElement).focus() }}
    >{l}{n != null ? <b>{n}</b> : null}</button>)}</div>
}

export function Dialog({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean | 'xl' }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId()
  useEffect(() => { const d = ref.current!; if (open && !d.open) { d.showModal(); d.querySelector<HTMLElement>('[data-first], [data-body] :is(input:not([hidden]), textarea)')?.focus() } else if (!open && d.open) d.close() }, [open])
  return <dialog ref={ref} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose() }} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }} className={cx('w-[calc(100vw-2rem)] overflow-visible rounded-panel border border-edge bg-surface p-0 shadow-[0_24px_60px_-12px_#000d]', wide === 'xl' ? 'max-w-4xl' : wide ? 'max-w-3xl' : 'max-w-lg')}>
    {open && <div className="flex max-h-[85dvh] flex-col"><header className="flex shrink-0 items-center justify-between gap-4 border-b border-line py-2 pr-2.5 pl-4"><h2 id={id} className="text-lg font-semibold text-ink">{title}</h2><IconButton icon={X} label="Close" onClick={onClose} /></header><div data-body className="min-h-0 scroll-pb-16 overflow-y-auto px-4 py-4">{children}</div>{footer && <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-line px-4 py-3">{footer}</footer>}</div>}
  </dialog>
}
export function Confirm({ open, onClose, title, children, action, run, danger = true }: { open: boolean; onClose: () => void; title: string; children: ReactNode; action: string; run: () => Promise<unknown>; danger?: boolean }) {
  return <Dialog open={open} onClose={onClose} title={title} footer={<><Button tone="ghost" onClick={onClose}>Cancel</Button><Button tone={danger ? 'danger' : 'primary'} onClick={async () => { await run(); onClose() }}>{action}</Button></>}><div className="space-y-3 text-soft">{children}</div></Dialog>
}

// Toasts ------------------------------------------------------------------------
let toasts: { id: number; text: string; tone: Tint }[] = [], n = 0
const subs = new Set<() => void>(), emit = () => subs.forEach((f) => f())
export function toast(text: string, tone: Tint = 'ok') { const id = ++n; toasts = [...toasts.slice(-3), { id, text, tone }]; emit(); setTimeout(() => { toasts = toasts.filter((t) => t.id !== id); emit() }, tone === 'bad' ? 9000 : 4500) }
export function Toasts() {
  const list = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => toasts), ref = useRef<HTMLDivElement>(null)
  useEffect(() => { const el = ref.current as any; if (el?.showPopover) { if (list.length) { if (el.matches(':popover-open')) el.hidePopover(); el.showPopover() } else if (el.matches(':popover-open')) el.hidePopover() } }, [list])
  return <div ref={ref} popover="manual" aria-live="polite" className="fixed inset-auto right-5 bottom-5 m-0 w-88 max-w-[calc(100vw-2.5rem)] space-y-2 overflow-visible bg-transparent p-0 text-ink">{list.map((t) => { const I = t.tone === 'bad' ? WarningCircle : t.tone === 'warn' ? Warning : CheckCircle; return <div key={t.id} className="rise flex items-start gap-3 rounded-panel border border-edge bg-surface px-3.5 py-2.5 shadow-[0_12px_32px_-8px_#000c]"><I size={17} weight="fill" className={cx('mt-0.5 shrink-0', t.tone === 'bad' ? 'text-bad' : t.tone === 'warn' ? 'text-warn' : 'text-ok')} /><p className="min-w-0 break-words">{t.text}</p></div> })}</div>
}

export function Time({ at }: { at: number }) { const now = useNow(30_000); return <time dateTime={new Date(at).toISOString()} title={when(at)} className="whitespace-nowrap">{ago(at, now)}</time> }
export function Pager({ total, pageSize, page, onPage }: { total: number; pageSize: number; page: number; onPage: (n: number) => void }) {
  const last = Math.max(1, Math.ceil(total / pageSize)); if (last === 1) return null
  return <nav aria-label="Pages" className="flex items-center justify-between gap-4 border-t border-line px-4 py-2 text-sm text-soft"><span>{(page - 1) * pageSize + 1} to {Math.min(total, page * pageSize)} of {total}</span><span className="flex gap-2"><Button small disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button><Button small disabled={page >= last} onClick={() => onPage(page + 1)}>Next</Button></span></nav>
}
export function Copy({ text, className }: { text: string; className?: string }) { return <button type="button" title="Copy" onClick={() => navigator.clipboard.writeText(text).then(() => toast('Copied.'), () => toast('The browser did not allow copying.', 'bad'))} className={cx('min-w-0 rounded text-left font-mono text-[0.8rem] break-all text-soft hover:text-ink', className)}>{text}</button> }
export function PlayerLink({ id, name }: { id: number | null; name: string | null }) { usePath(); return id ? <Link to={`/players/${id}`} className="font-medium text-ink hover:underline">{name ?? 'Unknown'}</Link> : <span className="text-soft">{name ?? 'Unknown'}</span> }

// Tables ------------------------------------------------------------------------
/** The column a table is sorted by, kept in the address. `usual` is the first direction of each column. */
export function useSort(first: string, usual: Record<string, 'asc' | 'desc'>) {
  const [sort, setSort] = useQuery('sort', first), [d, setDir] = useQuery('dir'), dir = d || usual[sort] || 'desc'
  return { sort, dir, by: (k: string) => { if (k === sort) setDir(dir === 'asc' ? 'desc' : 'asc'); else { setSort(k); setDir('') } } }
}
export function Th({ children, className, k, s }: { children?: ReactNode; className?: string; k?: string; s?: { sort: string; dir: string; by: (k: string) => void } }) {
  const on = !!k && s?.sort === k, I = s?.dir === 'asc' ? CaretUp : CaretDown
  return <th scope="col" aria-sort={on ? (s!.dir === 'asc' ? 'ascending' : 'descending') : undefined} className={cx('h-8 border-b border-line px-3 text-left text-xs font-medium whitespace-nowrap text-soft first:pl-4 last:pr-4', className)}>{k && s ? <button type="button" onClick={() => s.by(k)} className={cx('group -mx-1.5 flex items-center gap-1 rounded-chip px-1.5 py-0.5 hover:text-ink', on && 'font-semibold text-ink')}>{children}<I size={10} weight="bold" className={on ? '' : 'opacity-0 group-hover:opacity-60'} aria-hidden /></button> : children}</th>
}
/** Rows chosen for one action on all of them. Shift chooses a range. */
export function usePicked<T extends { id: number | string }>(rows: T[]) {
  const [ids, set] = useState<Set<T['id']>>(new Set()), last = useRef<T['id'] | null>(null), list = rows.filter((r) => ids.has(r.id))
  return { list, has: (r: T) => ids.has(r.id), all: rows.length > 0 && list.length === rows.length, clear: () => set(new Set()), toggleAll: () => set(list.length === rows.length ? new Set() : new Set(rows.map((r) => r.id))),
    toggle: (r: T, range?: boolean) => { const n = new Set(ids), on = !n.has(r.id), a = rows.findIndex((x) => x.id === last.current), b = rows.indexOf(r); for (const x of range && a >= 0 ? rows.slice(Math.min(a, b), Math.max(a, b) + 1) : [r]) if (on) n.add(x.id); else n.delete(x.id); last.current = r.id; set(n) } }
}
type Picked<T extends { id: number | string }> = ReturnType<typeof usePicked<T>>
export const PickAll = <T extends { id: number | string }>({ p }: { p: Picked<T> }) => <Th className="w-9"><input type="checkbox" className="tick" aria-label="Select all rows" ref={(e) => { if (e) e.indeterminate = p.list.length > 0 && !p.all }} checked={p.all} onChange={p.toggleAll} /></Th>
export const PickOne = <T extends { id: number | string }>({ p, row, name }: { p: Picked<T>; row: T; name: string }) => <Td className="w-9"><input type="checkbox" className="tick" aria-label={`Select ${name}`} checked={p.has(row)} onChange={() => {}} onClick={(e) => p.toggle(row, e.shiftKey)} /></Td>
/** Appears under the table while rows are chosen. */
export const Bulk = <T extends { id: number | string }>({ p, children }: { p: Picked<T>; children: ReactNode }) => p.list.length ? <div className="bulk rise" role="region" aria-label="Selected rows"><span className="mr-auto font-medium" aria-live="polite">{p.list.length} selected</span>{children}<IconButton icon={X} label="Clear the selection" onClick={p.clear} /></div> : null
export const SearchBox = ({ value, onChange, label, placeholder }: { value: string; onChange: (v: string) => void; label: string; placeholder?: string }) => <label className="find"><MagnifyingGlass aria-hidden size={15} /><input aria-label={label} placeholder={placeholder ?? label} value={value} spellCheck={false} onChange={(e) => onChange(e.target.value)} />{value && <button type="button" aria-label="Clear the search" onClick={() => onChange('')}><X size={13} weight="bold" /></button>}</label>
/** Filters that can be on together. The value is their names with commas. */
export function Chips({ value, onChange, items, label }: { value: string; onChange: (v: string) => void; items: [string, string, (number | null)?][]; label: string }) {
  const on = value ? value.split(',') : []
  return <div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>{items.map(([v, l, n]) => <button key={v} type="button" className="chip" aria-pressed={on.includes(v)} onClick={() => onChange((on.includes(v) ? on.filter((x) => x !== v) : [...on, v]).join())}>{l}{n ? ` ${n}` : ''}</button>)}{on.length > 0 && <button type="button" className="chip" onClick={() => onChange('')}>Clear</button>}</div>
}
export const Toolbar = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap items-center gap-2 border-b border-line p-2.5">{children}</div>
export const Td = ({ children, className }: { children?: ReactNode; className?: string }) => <td className={cx('h-9 border-b border-line px-3 py-1 align-middle first:pl-4 last:pr-4', className)}>{children}</td>
export const Table = ({ head, children }: { head: ReactNode; children: ReactNode }) => <div className="overflow-x-auto"><table className="w-full"><thead><tr>{head}</tr></thead><tbody>{children}</tbody></table></div>
