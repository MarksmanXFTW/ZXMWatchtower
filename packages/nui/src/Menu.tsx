// Watchtower by marksmanx
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowBendUpLeft, ArrowRight, CaretRight, Car, CheckCircle, Crosshair, GlobeHemisphereWest, type Icon, MagnifyingGlass, MapPin, Megaphone, UserCircle, UsersThree, Warning as WarnIcon, XCircle } from '@phosphor-icons/react'
import { formatDuration, GAME_ACTIONS, type GameAction } from '@watchtower/protocol'
import { ask, list, seconds, WEATHER, type MenuData, type Person, type Result } from './game.ts'
import vehicles from './vehicles.json'

type Field = { name: string; label: string; placeholder?: string; value?: string; long?: boolean; optional?: boolean; check?: (v: string) => string | null; options?: [string, string][] }
interface Item {
  id: string; label: string; hint?: string; icon?: Icon; right?: ReactNode; danger?: boolean; group?: string
  on?: boolean                     // a switch
  action?: string; target?: number; data?: Record<string, unknown>; done?: string   // asks the server
  open?: Page; run?: () => void; needs?: string   // needs: capability key; words after it: why it cannot be used
}
interface Page { id: string; title: string; search?: string; empty?: string; items?: () => Item[]; form?: { fields: Field[]; submit: string; danger?: boolean; presets?: () => { label: string; values: Record<string, string> }[]; action: string; target?: number; read: (v: Record<string, string>) => Record<string, unknown> | string; done: string }; person?: number }

const CAP: Partial<Record<GameAction, string>> = {
  'self.noclip': 'player.noclip', 'self.god': 'player.god', 'self.invisible': 'player.invisible', 'self.heal': 'player.heal', 'self.names': 'player.names', 'self.bucket': 'player.bucket', 'self.superjump': 'self.superjump',
  'tp.waypoint': 'player.teleport', 'tp.coords': 'player.teleport', 'tp.back': 'player.teleport', 'player.goto': 'player.teleport', 'player.bring': 'player.teleport', 'all.heal': 'player.heal', 'world.freeze_time': 'world.time',
}
const text = (name: string, label: string, placeholder: string): Field => ({ name, label, placeholder, long: true, check: (v) => v.trim() ? null : 'Write something first.' })

export function Menu({ data, change, close }: { data: MenuData; change: (c: Partial<MenuData>) => void; close: () => void }) {
  const [stack, setStack] = useState<{ page: Page; at: string | null; query: string }[]>([]), [toast, setToast] = useState<{ ok: boolean; text: string; key: number } | null>(null), [busy, setBusy] = useState<string | null>(null)
  const [sort, setSort] = useState<'distance' | 'id' | 'name'>('distance'), timer = useRef(0), mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const say = (ok: boolean, t: string) => { clearTimeout(timer.current); setToast({ ok, text: t, key: Date.now() }); timer.current = window.setTimeout(() => setToast(null), ok ? 3500 : 7000) }
  const push = (page: Page) => { setToast(null); setStack((s) => [...s, { page, at: null, query: '' }]) }, back = (keep = false) => { if (!keep) setToast(null); if (stack.length) setStack((s) => s.slice(0, -1)); else close() }

  const may = (a: string) => { const g = GAME_ACTIONS[a as GameAction]; return !g || data.master || list(data.permissions).includes(g.perm) }
  const blocked = (a?: string): { badge: string; why: string } | null => {
    if (!a) return null
    const c = data.caps[CAP[a as GameAction] ?? a]
    if (!c || c.state === 'ready') return null
    return c.state === 'setting_off' ? { badge: 'Off in config.cfg', why: `Add this line to config.cfg, then restart: ${c.setting}` } : { badge: 'Awaiting ZexM Native', why: c.note ?? '' }
  }
  async function send(action: string, target?: number, d: Record<string, unknown> = {}, done = 'Done.'): Promise<boolean> {
    if (busy) return false
    setBusy(action)
    let r: Result; try { r = await ask('action', { action, target, data: d }) } catch { r = { ok: false, error: 'The game did not answer.' } }
    if (!mounted.current) return r.ok
    setBusy(null)
    if (r.self) change({ self: r.self, ...(r.extra?.favorites ? { favorites: list(r.extra.favorites) } : {}) })
    say(r.ok, r.ok ? (r.extra?.ban ? `${done} ${r.extra.ban}` : r.extra?.removed ? `${done} ${r.extra.removed} empty vehicles removed.` : done) : r.error ?? 'Refused.')
    return r.ok
  }

  // Pages -------------------------------------------------------------------------
  const { self } = data, people = list(data.players), nameOf = (id?: number) => people.find((p) => p.id === id)?.name ?? 'this player'
  const personPage = (id: number, name: string): Page => ({ id: `p${id}`, title: name, person: id, items: () => {
    const p = people.find((x) => x.id === id)
    if (!p) return []
    const reason = text('reason', 'Reason', 'What happened')
    const presets = () => list(data.templates).map((t) => ({ label: t.label, values: { reason: t.reason, duration: t.duration_seconds ? short(t.duration_seconds) : 'permanent' } }))
    const mine = id === data.me
    return [
      ...(mine ? [] : [
        { id: 'goto', label: 'Go to player', action: 'player.goto', target: id, done: `You are next to ${name}.` },
        { id: 'bring', label: 'Bring player here', action: 'player.bring', target: id, done: `${name} is next to you.` },
        { id: 'spectate', label: 'Watch', on: self.spectate === id, action: 'player.spectate', target: id, data: { on: self.spectate !== id }, done: self.spectate === id ? 'You are back.' : `Watching ${name}.` }] satisfies Item[]),
      { id: 'heal', label: p.alive ? 'Heal' : 'Revive', action: 'player.heal', target: id, done: `${name} is healthy.` },
      { id: 'freeze', label: 'Freeze', on: p.frozen, action: 'player.freeze', target: id, data: { on: !p.frozen }, done: p.frozen ? `${name} can move again.` : `${name} is frozen.` },
      ...(mine ? [] : [
        { id: 'message', label: 'Send a message', action: 'player.message', open: { id: 'message', title: `To ${name}`, form: { fields: [text('text', 'Message', 'What they will read')], submit: 'Send message', action: 'player.message', target: id, read: (v) => ({ text: v.text!.trim() }), done: 'Message sent.' } } },
        { id: 'warn', label: 'Warn', action: 'player.warn', group: 'Moderation', open: { id: 'warn', title: `Warn ${name}`, form: { fields: [reason], submit: 'Send warning', action: 'player.warn', target: id, read: (v) => ({ reason: v.reason!.trim() }), done: `${name} was warned.` } } },
        { id: 'kick', label: 'Kick', action: 'player.kick', group: 'Moderation', open: { id: 'kick', title: `Kick ${name}`, form: { fields: [reason], submit: 'Kick player', danger: true, action: 'player.kick', target: id, read: (v) => ({ reason: v.reason!.trim() }), done: `${name} was kicked.` } } },
        { id: 'ban', label: 'Ban', danger: true, action: 'player.ban', group: 'Moderation', open: { id: 'ban', title: `Ban ${name}`, form: { presets, fields: [reason, { name: 'duration', label: 'How long', placeholder: '2h, 7d, 4w or permanent', value: '1d', check: (v) => seconds(v) === undefined ? 'Write 30m, 2h, 7d, 4w or permanent.' : null }], submit: 'Ban player', danger: true, action: 'player.ban', target: id, read: (v) => ({ reason: v.reason!.trim(), durationSeconds: seconds(v.duration!) ?? null }), done: `${name} is banned.` } } }] satisfies Item[]),
      { id: 'drunk', label: 'Make drunk', hint: 'For one minute', group: 'Fun', action: 'player.drunk', target: id, done: `${name} is drunk.` },
      { id: 'fire', label: 'Set on fire', hint: 'For 8 seconds. It hurts.', group: 'Fun', action: 'player.fire', target: id, done: `${name} is on fire.` },
      { id: 'attack', label: 'Wild attack', group: 'Fun', action: 'player.attack', target: id },
    ]
  } })
  const spawn = (m: (string | number)[]): Item => ({ id: `v${m[0]}`, label: String(m[1]), right: <span className="font-mono text-[0.85rem] text-faint">{m[0]}</span>, hint: m[2] ? undefined : 'Not tried in the game yet', action: 'vehicle.spawn', data: { model: m[0] }, done: `${m[1]} is on its way.` })
  const number = (name: string, label: string, low: number, high: number, value?: string): Field => ({ name, label, value, placeholder: `${low} to ${high}`, check: (v) => v.trim() !== '' && Number(v) >= low && Number(v) <= high ? null : `Write a number from ${low} to ${high}.` })

  const pages: Record<string, Page> = {
    players: { id: 'players', title: 'Players', search: 'Name or number', empty: 'Nobody has this name or number.', items: () => [...people].sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name) : sort === 'id' ? a.id - b.id : Number(a.id === data.me) - Number(b.id === data.me) || a.distance - b.distance).map((p) => ({ id: `p${p.id}`, label: p.name, right: <PersonFacts p={p} me={p.id === data.me} warns={data.facts[p.id]?.warns} bans={data.facts[p.id]?.bans} />, open: personPage(p.id, p.name) })) },
    self: { id: 'self', title: 'Yourself', items: () => [
      { id: 'noclip', label: 'NoClip', hint: 'Fly through walls. F9 closes the menu.', on: self.noclip, action: 'self.noclip', data: { on: !self.noclip }, done: self.noclip ? 'NoClip is off.' : 'NoClip is on.' },
      { id: 'fast', label: 'Fast NoClip', hint: 'Four times the speed', action: 'self.noclip', data: { on: true, speed: 4 }, done: 'Fast NoClip is on.' },
      { id: 'god', label: 'God mode', on: self.god, action: 'self.god', data: { on: !self.god }, done: self.god ? 'God mode is off.' : 'Nothing hurts you.' },
      { id: 'invisible', label: 'Invisible', hint: 'Your vehicle stays visible', on: self.invisible, action: 'self.invisible', data: { on: !self.invisible }, done: self.invisible ? 'Players see you again.' : 'Players do not see you.' },
      { id: 'names', label: 'Names overhead', hint: 'Only you see them', on: self.names, action: 'self.names', data: { on: !self.names }, done: self.names ? 'Names are hidden.' : 'Names are shown.' },
      { id: 'heal', label: 'Heal or revive yourself', action: 'self.heal', done: 'You are healthy.' },
      { id: 'jump', label: 'Super jump', action: 'self.superjump' },
      { id: 'bucket', label: 'Dimension', right: <Value>{self.bucket}</Value>, hint: 'Players in another number do not see you', action: 'self.bucket', open: { id: 'bucket', title: 'Dimension', form: { fields: [number('bucket', 'Number (0 is the normal world)', 0, 65535, String(self.bucket))], submit: 'Change dimension', action: 'self.bucket', read: (v) => ({ bucket: Number(v.bucket) }), done: 'Dimension changed.' } } },
    ] },
    teleport: { id: 'teleport', title: 'Teleport', search: 'Find a place', empty: 'No place has this name.', items: () => [
      { id: 'waypoint', label: 'To the waypoint', action: 'tp.waypoint', done: 'You are at the waypoint.' },
      { id: 'back', label: 'Back to the last place', right: <Value>{self.back}</Value>, action: 'tp.back', done: 'You are back.' },
      { id: 'coords', label: 'To coordinates', action: 'tp.coords', open: { id: 'coords', title: 'Coordinates', form: { fields: [{ name: 'at', label: 'X, Y, Z', placeholder: '123.4, -567.8, 30.0', check: (v) => numbers(v).length >= 3 ? null : 'Write three numbers.' }], submit: 'Teleport', action: 'tp.coords', read: (v) => { const [x, y, z, heading] = numbers(v.at!); return { x, y, z, heading } }, done: 'You are there.' } } },
      { id: 'save', label: 'Save this place', action: 'tp.coords', open: { id: 'save', title: 'Save this place', form: { fields: [{ name: 'label', label: 'Name', placeholder: 'Pier', check: (v) => v.trim() ? null : 'Give it a name.' }], submit: 'Save place', action: 'favorite.add', read: (v) => ({ label: v.label!.trim() }), done: 'Place saved.' } } },
      ...list(data.favorites).map((f): Item => ({ id: `f${f.id}`, label: f.label, group: 'Saved places', icon: MapPin, action: 'tp.coords', data: { x: f.x, y: f.y, z: f.z, heading: f.heading ?? undefined }, done: `You are at ${f.label}.` })),
      ...(list(data.favorites).some((f) => f.admin_id !== null) ? [{ id: 'remove', label: 'Remove a saved place', group: 'Saved places', open: { id: 'remove', title: 'Remove a place', empty: 'No saved place is left.', items: () => list(data.favorites).filter((f) => f.admin_id !== null).map((f) => ({ id: `f${f.id}`, label: f.label, danger: true, action: 'favorite.remove', data: { id: f.id }, done: `${f.label} was removed.` })) } } as Item] : []),
    ] },
    vehicles: { id: 'vehicles', title: 'Vehicles', items: () => [
      { id: 'search', label: 'Spawn by name', icon: MagnifyingGlass, action: 'vehicle.spawn', open: { id: 'vsearch', title: 'Spawn by name', search: 'Name or model', empty: 'ZexM has no vehicle with this name.', items: () => vehicles.flatMap((c) => c.models.map(spawn)) } },
      { id: 'cats', label: 'Spawn by category', action: 'vehicle.spawn', open: { id: 'vcats', title: 'Categories', items: () => vehicles.map((c) => ({ id: c.name, label: c.name, right: <Value>{c.models.length}</Value>, open: { id: c.name, title: c.name, search: 'Name or model', empty: 'No vehicle here has this name.', items: () => c.models.map(spawn) } })) } },
      { id: 'repair', label: 'Repair', group: 'Your vehicle, or the closest one', action: 'vehicle.repair', done: 'Repaired.' },
      { id: 'delete', label: 'Delete', group: 'Your vehicle, or the closest one', danger: true, action: 'vehicle.delete', done: 'Deleted.' },
      { id: 'flip', label: 'Put on its wheels', group: 'The vehicle you sit in', action: 'vehicle.flip', done: 'Back on its wheels.' },
      { id: 'boost', label: 'Boost', group: 'The vehicle you sit in', action: 'vehicle.boost', done: 'Go!' },
      { id: 'refuel', label: 'Refuel', group: 'The vehicle you sit in', action: 'vehicle.refuel', done: 'The tank is full.' },
    ] },
    world: { id: 'world', title: 'World', items: () => [
      { id: 'weather', label: 'Weather', action: 'world.weather', open: { id: 'weather', title: 'Weather', items: () => WEATHER.map(([name, label]) => ({ id: name, label, action: 'world.weather', data: { name }, done: `${label} in 15 seconds.` })) } },
      { id: 'time', label: 'Time', action: 'world.time', open: { id: 'time', title: 'Time', items: () => [['Dawn', 6], ['Morning', 9], ['Noon', 12], ['Afternoon', 16], ['Sunset', 19], ['Night', 22], ['Midnight', 0]].map(([label, hour]) => ({ id: String(hour), label: String(label), right: <Value>{String(hour).padStart(2, '0')}:00</Value>, action: 'world.time', data: { hour, minute: 0 }, done: `${label}.` })) } },
      { id: 'freeze', label: 'Stop the clock', on: self.timeFrozen, action: 'world.freeze_time', data: { on: !self.timeFrozen }, done: self.timeFrozen ? 'The clock runs again.' : 'The clock is stopped.' },
      { id: 'clear', label: 'Clear the area', hint: 'Traffic, pedestrians and wrecks near you', action: 'world.clear', open: { id: 'clear', title: 'Clear the area', items: () => [25, 50, 100, 250, 500].flatMap((radius) => [
        { id: `${radius}`, label: `${radius} metres`, group: 'Traffic and pedestrians', action: 'world.clear', data: { radius }, done: 'The area is clear.' },
        { id: `v${radius}`, label: `${radius} metres`, group: 'Also the empty vehicles of players', danger: true, action: 'world.clear', data: { radius, vehicles: true }, done: 'The area is clear.' }]).sort((a, b) => Number(!!a.danger) - Number(!!b.danger)) } },
    ] },
    everyone: { id: 'everyone', title: 'Everyone', items: () => [
      { id: 'announce', label: 'Announcement', action: 'all.announce', open: { id: 'announce', title: 'Announcement', form: { fields: [text('text', 'To everyone on the server', 'Restart in 10 minutes'), { name: 'style', label: 'Style', value: 'info', options: [['info', 'Info'], ['warning', 'Warning'], ['urgent', 'Urgent']] }], submit: 'Announce', action: 'all.announce', read: (v) => ({ text: v.text!.trim(), style: v.style }), done: 'Announced.' } } },
      { id: 'healall', label: 'Heal and revive everyone', action: 'all.heal', done: 'Everyone is healthy.' },
    ] },
  }
  const link = (id: string, label: string, icon: Icon, right?: ReactNode): Item => ({ id, label, icon, right, open: pages[id]! })
  const root: Page = { id: 'root', title: data.server || 'Watchtower', items: () => [link('players', 'Players', UsersThree, <Value>{people.length}</Value>), link('self', 'Yourself', UserCircle), link('teleport', 'Teleport', Crosshair), link('vehicles', 'Vehicles', Car), link('world', 'World', GlobeHemisphereWest), link('everyone', 'Everyone', Megaphone)]
    .filter((l) => l.id === 'players' || l.open!.items!().some((i) => !i.action || may(i.action))) }

  // A page in the stack is rebuilt from the newest data, by following the same path again.
  const found: Page[] = [root]
  for (const s of stack) { const parent = found.at(-1)!, next = parent.items?.().find((i) => i.open?.id === s.page.id)?.open; found.push(next ?? s.page) }
  const page = found.at(-1)!, top = stack.at(-1), [rootAt, setRootAt] = useState<string | null>(null)
  const setTop = (c: { at?: string | null; query?: string }) => stack.length ? setStack((s) => s.map((x, i) => i === s.length - 1 ? { ...x, ...c } : x)) : c.at !== undefined && setRootAt(c.at)

  const q = (top?.query ?? '').trim().toLowerCase()
  const all = (page.items?.() ?? []).filter((i) => !i.action || may(i.action))
  const items = (q ? all.filter((i) => `${i.label} ${i.id.slice(1)}`.toLowerCase().includes(q)) : all).slice(0, 700)
  const at = Math.max(0, items.findIndex((i) => i.id === (top ? top.at : rootAt))), current = items[at]
  const use = (i: Item) => {
    if (blocked(i.action)) return   // the reason is already written under the list
    if (i.open) return push(i.open)
    if (i.action) void send(i.action, i.target, i.data, i.done).then((ok) => { if (ok && i.action === 'favorite.remove') setTop({ at: null }) })
  }

  const keys = useRef<(e: KeyboardEvent) => void>(() => {})
  keys.current = (e) => {
    if (e.key === 'F9' || e.key === 'Escape') { e.preventDefault(); return close() }
    if (page.form) return
    const move = (n: number) => { e.preventDefault(); if (items.length) setTop({ at: items[(at + n + items.length) % items.length]!.id }) }
    const jump = (n: number) => { e.preventDefault(); if (items.length) setTop({ at: items[Math.max(0, Math.min(items.length - 1, at + n))]!.id }) }
    if (e.key === 'ArrowDown') move(1); else if (e.key === 'ArrowUp') move(-1)
    else if (e.key === 'PageDown') jump(8); else if (e.key === 'PageUp') jump(-8)
    else if (e.key === 'Enter' || e.key === 'ArrowRight' && current?.open) { e.preventDefault(); if (!e.repeat && current) use(current) }
    else if (page.id === 'players' && e.key === 'Tab') { e.preventDefault(); setSort(sort === 'distance' ? 'id' : sort === 'id' ? 'name' : 'distance') }
    else if (e.key === 'Backspace' && !top?.query || e.key === 'ArrowLeft') { e.preventDefault(); if (stack.length) back() }
    else if (e.key === 'Backspace') { e.preventDefault(); setTop({ query: top!.query.slice(0, -1), at: null }) }
    else if (page.search && e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) { e.preventDefault(); setTop({ query: ((top?.query ?? '') + e.key).slice(0, 40), at: null }) }
  }
  useLayoutEffect(() => { const f = (e: KeyboardEvent) => keys.current(e); addEventListener('keydown', f); return () => removeEventListener('keydown', f) }, [])

  const gone = page.person !== undefined && !people.some((p) => p.id === page.person), block = blocked(current?.action), person = people.find((p) => p.id === page.person)
  return <section aria-label="Watchtower menu" className="enter glass fixed top-[6vh] left-[2.2vw] flex max-h-[84vh] w-[31rem] flex-col overflow-hidden">
    <header className="border-b border-line px-5 pt-4 pb-3.5">
      {stack.length > 0 && <button onClick={() => back()} className="mb-2 flex items-center gap-2 rounded-chip text-[0.95rem] text-soft hover:text-ink"><ArrowBendUpLeft weight="bold" />{found.at(-2)!.title}</button>}
      <h1 className="title truncate text-[1.45rem]">{page.title}</h1>
      {person && <PersonLine p={person} facts={data.facts[person.id]} />}
      {page.id === 'players' && <div role="group" aria-label="Sort by" className="mt-3 flex items-center gap-3"><span className="segment">{([['distance', 'Distance'], ['id', 'Number'], ['name', 'Name']] as const).map(([k, l]) => <button key={k} aria-pressed={sort === k} onClick={() => setSort(k)} className="segment-item text-[0.92rem]">{l}</button>)}</span><span className="ml-auto text-[0.88rem] text-faint"><Key k="Tab">sort</Key></span></div>}
      {page.search && <p className="field mt-3 flex items-center gap-3"><MagnifyingGlass weight="bold" className="shrink-0 text-faint" />{top?.query ? <span className="truncate whitespace-pre">{top.query}<i aria-hidden className="ml-px inline-block h-[1.1em] w-0.5 translate-y-[0.2em] bg-accent" /></span> : <span className="text-faint">{page.search}: just type</span>}</p>}
    </header>
    {page.form ? <Form key={page.id} page={page} busy={!!busy} back={back} send={async (d) => { let x = d; if (page.form!.action === 'favorite.add') x = { ...d, ...(await ask<object>('where')) }; if (await send(page.form!.action, page.form!.target, x, page.form!.done)) back(true) }} />
      : gone ? <p className="px-5 py-5 text-soft">{page.title} has left the server.</p>
      : items.length === 0 ? <p className="px-5 py-5 text-soft">{page.empty ?? 'You have no permission for the tools on this page.'}</p>
      : <Rows items={items} at={at} blocked={blocked} busy={busy} pick={(i) => { setTop({ at: i.id }); use(i) }} hover={(i) => setTop({ at: i.id })} />}
    {!page.form && block && <p className="mx-3 mb-3 rounded-control border border-line bg-raised px-3.5 py-2.5 text-[0.95rem] text-soft select-text">{block.why}</p>}
    <div aria-live="polite">{toast && <p key={toast.key} className="drop mx-3 mb-3 flex items-start gap-3 rounded-control border border-line bg-raised px-3.5 py-2.5 font-medium wrap-anywhere">{toast.ok ? <CheckCircle weight="fill" className="mt-0.5 size-5 shrink-0 text-ok" /> : <XCircle weight="fill" className="mt-0.5 size-5 shrink-0 text-bad" />}{toast.text}</p>}</div>
    <footer className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-5 py-3 text-[0.88rem] text-faint">
      {page.form ? <><Key k="Tab">next field</Key><Key k="Ctrl Enter">send</Key></> : <><Key k="↑ ↓">move</Key><Key k="Enter">choose</Key>{stack.length > 0 && <Key k="Backspace">back</Key>}</>}<Key k="F9">close</Key><span className="ml-auto">By marksmanx · v{__VERSION__}</span>
    </footer>
  </section>
}

function Rows({ items, at, blocked, busy, pick, hover }: { items: Item[]; at: number; blocked: (a?: string) => { badge: string } | null; busy: string | null; pick: (i: Item) => void; hover: (i: Item) => void }) {
  const box = useRef<HTMLUListElement>(null), moved = useRef({ x: 0, y: 0 })
  useLayoutEffect(() => { const el = box.current?.querySelector<HTMLElement>('[data-at]'); if (at === 0) box.current!.scrollTop = 0; else el?.scrollIntoView({ block: 'nearest' }) }, [at, items.length])
  return <ul ref={box} className="min-h-0 flex-1 scroll-py-2 overflow-y-auto p-2" onPointerMove={(e) => { if (Math.abs(e.screenX - moved.current.x) + Math.abs(e.screenY - moved.current.y) < 2) return; moved.current = { x: e.screenX, y: e.screenY }; const i = (e.target as HTMLElement).closest<HTMLElement>('[data-i]'); if (i && Number(i.dataset.i) !== at) hover(items[Number(i.dataset.i)]!) }}>
    {items.map((i, n) => {
      const here = n === at, b = blocked(i.action), I = i.icon
      return <li key={i.id} style={items.length > 60 ? { contentVisibility: 'auto', containIntrinsicSize: 'auto 3rem' } : undefined}>
        {i.group && i.group !== items[n - 1]?.group && <h2 className="px-3 pt-4 pb-1.5 text-[0.92rem] font-medium text-soft">{i.group}</h2>}
        <button data-i={n} data-at={here || undefined} aria-current={here || undefined} aria-pressed={i.on} aria-disabled={!!b || undefined} tabIndex={-1} onClick={() => pick(i)} className={`flex min-h-[2.65rem] w-full items-center gap-3 rounded-control px-3 py-1.5 text-left outline-none ${here ? 'bg-accent text-canvas' : 'text-ink'}`}>
          {I && <I weight={here ? 'fill' : 'regular'} className={`size-[1.35rem] shrink-0 ${here ? '' : 'text-soft'}`} />}
          <span className="min-w-0 flex-1"><span className={`block truncate text-[1.08rem] font-medium ${here ? '' : b ? 'text-faint' : i.danger ? 'text-bad' : ''}`}>{i.label}</span>{i.hint && !b && <span className={`block truncate text-[0.88rem] ${here ? 'text-canvas/80' : 'text-faint'}`}>{i.hint}</span>}</span>
          {b ? <span className={`shrink-0 rounded-chip px-2 py-0.5 text-[0.85rem] font-medium ${here ? 'bg-canvas/15' : 'bg-raised text-soft'}`}>{b.badge}</span> : <>
            {i.right && <span className={`shrink-0 ${here ? '[&_*]:!text-canvas' : ''}`}>{i.right}</span>}
            {i.on !== undefined && <span className={`relative h-5 w-9 shrink-0 rounded-chip transition-colors duration-150 ${i.on ? here ? 'bg-canvas' : 'bg-accent' : here ? 'bg-canvas/30' : 'bg-lift'}`}><span className={`absolute top-[3px] left-[3px] size-3.5 rounded-[2px] transition-transform duration-150 ${i.on ? `translate-x-4 ${here ? 'bg-accent' : 'bg-canvas'}` : here ? 'bg-canvas' : 'bg-soft'}`} /></span>}
            {i.open && <CaretRight weight="bold" className={`shrink-0 ${here ? '' : 'text-faint'}`} />}
            {busy && busy === i.action && here && <span role="status" aria-label="Working" className="size-4 shrink-0 animate-spin rounded-full border-2 border-canvas border-t-transparent" />}</>}
        </button>
      </li>
    })}
  </ul>
}

function Form({ page, busy, back, send }: { page: Page; busy: boolean; back: () => void; send: (d: Record<string, unknown>) => Promise<void> }) {
  const f = page.form!, [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(f.fields.map((x) => [x.name, x.value ?? '']))), [errors, setErrors] = useState<Record<string, string>>({}), first = useRef<any>(null), presets = f.presets?.() ?? []
  useLayoutEffect(() => { first.current?.focus() }, [])
  const submit = () => {
    if (busy) return
    const bad = Object.fromEntries(f.fields.map((x) => [x.name, x.check?.(v[x.name]!) ?? '']).filter(([, m]) => m)); setErrors(bad)
    if (Object.keys(bad).length) return
    const d = f.read(v); if (typeof d === 'object') void send(d)
  }
  return <form onSubmit={(e) => { e.preventDefault(); submit() }} onKeyDown={(e) => { if (e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); submit() } else if (e.key === 'Backspace' && !f.fields.some((x) => !x.options && v[x.name]) && (e.target as HTMLElement).tagName !== 'BUTTON') { e.preventDefault(); back() } }} className="min-h-0 flex-1 overflow-y-auto px-5 pt-4 pb-3">
    {presets.length > 0 && <fieldset className="mb-5"><legend className="mb-2 font-medium text-soft">Ready-made reasons</legend><div className="flex flex-wrap gap-2">{presets.map((p) => <button key={p.label} type="button" onClick={() => { setV({ ...v, ...p.values }); setErrors({}) }} className="rounded-control border border-line bg-raised px-3 py-1.5 text-[0.95rem] font-medium outline-none hover:bg-lift focus-visible:ring-2 focus-visible:ring-accent">{p.label}</button>)}</div></fieldset>}
    {f.fields.map((x, n) => { const p = { ref: n === 0 ? first : undefined, id: `f-${x.name}`, className: 'field', value: v[x.name], placeholder: x.placeholder, 'aria-invalid': !!errors[x.name], 'aria-describedby': errors[x.name] ? `e-${x.name}` : undefined, onChange: (e: any) => { setV({ ...v, [x.name]: e.target.value }); setErrors({ ...errors, [x.name]: '' }) } }
      if (x.options) return <fieldset key={x.name} className="mb-4"><legend className="mb-2 font-medium text-soft">{x.label}</legend><div className="segment">{x.options.map(([k, l]) => <label key={k} className="segment-item"><input type="radio" name={x.name} value={k} checked={v[x.name] === k} onChange={() => setV({ ...v, [x.name]: k })} className="sr-only" />{l}</label>)}</div></fieldset>
      return <div key={x.name} className="mb-4"><label htmlFor={p.id} className="mb-2 block font-medium text-soft">{x.label}</label>{x.long ? <textarea {...p} rows={3} maxLength={500} style={{ resize: 'none' }} /> : <input {...p} maxLength={80} autoComplete="off" spellCheck={false} />}{errors[x.name] && <p id={`e-${x.name}`} className="mt-1.5 flex items-center gap-2 text-bad"><WarnIcon weight="fill" />{errors[x.name]}</p>}</div> })}
    <button disabled={busy} className={`mt-1 mb-2 inline-flex items-center gap-2 rounded-control px-4 py-2 font-semibold text-canvas outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-canvas disabled:opacity-60 ${f.danger ? 'bg-bad' : 'bg-accent hover:bg-accent-hi'}`}>{busy ? 'Working' : f.submit}<ArrowRight weight="bold" /></button>
  </form>
}

const Value = ({ children }: { children: ReactNode }) => <span className="font-mono text-[0.95rem] text-soft">{children}</span>
const Key = ({ k, children }: { k: string; children: ReactNode }) => <span className="flex items-center gap-1.5"><kbd className="rounded-chip border border-line bg-raised px-1.5 py-0.5 font-sans text-[0.82rem] font-medium text-soft">{k}</kbd>{children}</span>
function PersonFacts({ p, me, warns, bans }: { p: Person; me: boolean; warns?: number; bans?: number }) {
  return <span className="flex items-center gap-3 text-[0.9rem] text-soft">{!p.alive && <span className="text-bad">Down</span>}{p.frozen && <span className="text-info">Frozen</span>}{!!(warns || bans) && <span className="flex items-center gap-1 text-warn"><WarnIcon weight="fill" aria-label="Warnings and bans" />{(warns ?? 0) + (bans ?? 0)}</span>}<span>{me ? 'You' : `${p.distance} m`}</span><span className="min-w-[1.6rem] text-right font-mono">{p.id}</span></span>
}
function PersonLine({ p, facts }: { p: Person; facts?: { warns: number; bans: number; playtime: number } }) {
  return <p className="mt-2 text-soft">Number <span className="font-mono">{p.id}</span> · {p.ping} ms{facts && <> · played {formatDuration(facts.playtime)}<br /><span className={facts.warns ? 'text-warn' : ''}>{facts.warns} {facts.warns === 1 ? 'warning' : 'warnings'}</span> · <span className={facts.bans ? 'text-bad' : ''}>{facts.bans} {facts.bans === 1 ? 'ban' : 'bans'}</span></>}</p>
}
const numbers = (t: string) => (t.replace(/vector[34]|[()]/g, ' ').match(/-?\d+(\.\d+)?/g) ?? []).map(Number)
const short = (s: number) => s % 604800 === 0 ? `${s / 604800}w` : s % 86400 === 0 ? `${s / 86400}d` : s % 3600 === 0 ? `${s / 3600}h` : `${Math.round(s / 60)}m`
