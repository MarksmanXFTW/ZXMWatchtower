// Watchtower by marksmanx
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Archive, ArrowClockwise, ArrowsClockwise, Gavel, MagnifyingGlass, Megaphone, User, UserMinus, type Icon } from '@phosphor-icons/react'
import type { ResourceInfo } from '@watchtower/protocol'
import { NAV, allowed } from './App.tsx'
import { api, can, go, useDebounced, useStatus, useTopic } from './lib.ts'
import { toast } from './ui.tsx'
import { ACTS, moderate } from './moderate.tsx'

interface Item { key: string; label: string; hint: string; icon: Icon; run: () => unknown }
/** Find a page or a player, or act: "ban vice", "restart zex_garage", "announce". */
export function Palette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null), [text, setText] = useState(''), [at, setAt] = useState(0), [found, setFound] = useState<{ for: string; rows: any[] }>({ for: '', rows: [] })
  const s = useStatus(), resources = useTopic<ResourceInfo[]>(open && can('resources.control') ? 'resources' : null), typed = text.trim().toLowerCase(), first = typed.split(/\s+/)[0]!, verb = ACTS.find((a) => a.act === first && can(a.need)), name = verb ? typed.slice(first.length).trim() : typed, q = useDebounced(name, 150)
  // Only people found for exactly what is typed now: a quick Enter must never act on the person of an earlier search.
  const wants = (verb?.act ?? '') + ' ' + name, fresh = found.for === wants, people = fresh ? found.rows : []
  useLayoutEffect(() => { const d = ref.current!; if (open && !d.open) { setText(''); setAt(0); setFound({ for: '', rows: [] }); d.showModal() } else if (!open && d.open) d.close() }, [open])
  useEffect(() => { if (!open || !can('players.view') || (!q && !verb) || q !== name) return; let on = true; api('GET', `/players?text=${encodeURIComponent(q)}${q ? '' : '&filter=online'}`).then((r) => on && setFound({ for: wants, rows: r.rows.slice(0, 6) }), () => {}); return () => { on = false } }, [q, open, wants])
  const items = useMemo<Item[]>(() => {
    const m = (x: string) => x.toLowerCase().includes(typed), told = (p: Promise<unknown>, t: string) => p.then(() => toast(t), (e) => toast(e.message, 'bad'))
    const where = (p: any) => (p.serverId !== null ? `Online, ID ${p.serverId}` : p.ban ? `Banned, ${p.ban}` : 'Player')
    if (verb) return people.map((p) => ({ key: `${verb.act}${p.id}`, label: `${verb.label} ${p.name}`, hint: where(p), icon: verb.icon, run: () => moderate(verb.act, [p]) }))
    const acts: Item[] = people.length ? ACTS.filter((a) => can(a.need) && (!a.live || people[0].serverId !== null)).map((a) => ({ key: a.act, label: `${a.label} ${people[0].name}`, hint: 'Action', icon: a.icon, run: () => moderate(a.act, [people[0]]) })) : []
    const pages: Item[] = NAV.flatMap((g) => g.items.filter((i) => allowed(i.need) && m(i.label)).map((i) => ({ key: i.to, label: i.label, hint: 'Page', icon: i.icon, run: () => go(i.to) })))
    const extra = ([can('server.announce') && { key: 'say', label: 'Announce to everyone', hint: 'Action', icon: Megaphone, run: () => go('/?announce=1') }, can('bans.create') && { key: 'nb', label: 'New ban by identifier', hint: 'Action', icon: Gavel, run: () => go('/bans?new=1') },
      can('players.kick') && s?.players && { key: 'ka', label: 'Kick everyone', hint: 'Action', icon: UserMinus, run: () => moderate('everyone', []) }, can('backups.manage') && { key: 'bu', label: 'Back up now', hint: 'Action', icon: Archive, run: () => told(api('POST', '/backups'), 'Backup made.') },
      can('resources.control') && s?.canType && { key: 'rf', label: 'Refresh resources', hint: 'Action', icon: ArrowsClockwise, run: () => told(api('POST', '/resources', { action: 'refresh' }), 'The server looked for new resources.') }] as (Item | false)[]).filter((x): x is Item => !!x && m(x.label))
    const res: Item[] = typed && s?.canType ? (resources ?? []).filter((r) => r.state !== 'stopped' && m(`restart ${r.name}`)).slice(0, 5).map((r) => ({ key: `r${r.name}`, label: `Restart ${r.name}`, hint: 'Resource', icon: ArrowClockwise, run: () => told(api('POST', '/resources', { action: 'restart', name: r.name }), `Sent: restart ${r.name}`) })) : []
    return [...people.map((p) => ({ key: `p${p.id}`, label: p.name, hint: where(p), icon: User as Icon, run: () => go(`/players/${p.id}`) })), ...acts, ...(typed ? [...pages, ...extra] : [...extra, ...pages]), ...res]
  }, [typed, found, resources, s?.players, s?.canType])
  const pick = (i = at) => { const x = items[i]; if (x) { onClose(); void x.run() } }
  useEffect(() => { ref.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }) }, [at])
  return <dialog ref={ref} aria-label="Find or act" onCancel={(e) => { e.preventDefault(); onClose() }} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }} className="mt-[14vh] w-[calc(100vw-2rem)] max-w-xl rounded-panel border border-edge bg-surface p-0 shadow-[0_24px_60px_-12px_#000d]">
    <div className="flex items-center gap-3 px-4"><MagnifyingGlass size={17} className="text-faint" /><input role="combobox" aria-label="Find a player or page" aria-expanded="true" aria-controls="find-list" aria-activedescendant={items[at] ? `f${at}` : undefined} autoFocus value={text} onChange={(e) => { setText(e.target.value); setAt(0) }} placeholder='Player, page or action, such as "ban vice"'
      onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % Math.max(1, items.length)) } else if (e.key === 'Enter') { e.preventDefault(); pick() } }} className="h-12 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint" /><kbd>Esc</kbd></div>
    <ul id="find-list" role="listbox" aria-label="Results" className="finder max-h-[50vh] overflow-y-auto border-t border-line p-1.5">{items.map((x, i) => <li key={x.key} id={`f${i}`} role="option" aria-selected={i === at} onMouseMove={() => setAt(i)} onClick={() => pick(i)}><x.icon size={16} aria-hidden /><span className="truncate">{x.label}</span><small>{x.hint}</small></li>)}{!items.length && <li className="px-3 py-6 text-center text-soft">{!fresh && name && can('players.view') ? 'Searching…' : verb && !name ? 'Type the name of a player.' : `Nothing matches "${text}".`}</li>}</ul>
  </dialog>
}
