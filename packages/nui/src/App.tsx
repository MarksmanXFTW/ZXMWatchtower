// Watchtower by marksmanx
import { useEffect, useState } from 'react'
import { ChatCircleText, MegaphoneSimple, Siren, Warning as Warn } from '@phosphor-icons/react'
import { ask, type MenuData, type Note, type Person, type Self, type Warning } from './game.ts'
import { Menu } from './Menu.tsx'
import { WarningScreen } from './WarningScreen.tsx'

interface Shown extends Note { key: number; kind: 'announce' | 'message' }
let keys = 0

export function App() {
  const [menu, setMenu] = useState<MenuData | null>(null), [warning, setWarning] = useState<Warning | null>(null), [notes, setNotes] = useState<Shown[]>([])
  useEffect(() => {
    const note = (kind: Shown['kind'], n: Note) => {
      const key = ++keys
      setNotes((o) => [...o.slice(-3), { ...n, kind, key }])
      setTimeout(() => setNotes((o) => o.filter((x) => x.key !== key)), Math.min(20_000, 6000 + n.text.length * 60))
    }
    const hear = (e: MessageEvent) => {
      const { action, data } = e.data ?? {}
      if (action === 'menu') setMenu(data)
      else if (action === 'close') setMenu(null)
      else if (action === 'people') setMenu((m) => m && { ...m, players: data.players as Person[], self: data.self as Self })
      else if (action === 'warn') setWarning(data)
      else if (action === 'announce' || action === 'message') note(action, data)
    }
    window.addEventListener('message', hear)
    void ask('ready').catch(() => {})
    return () => window.removeEventListener('message', hear)
  }, [])
  const close = () => { setMenu(null); void ask('close').catch(() => {}) }
  return <>
    {menu && !warning && <Menu data={menu} change={(c) => setMenu((m) => m && { ...m, ...c })} close={close} />}
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 top-[5vh] z-10 flex flex-col items-center gap-3">
      {!warning && notes.map((n) => <NoteCard key={n.key} note={n} />)}
    </div>
    {warning && <WarningScreen key={warning.id} warning={warning} done={() => { setWarning(null); void ask('warned', { id: warning.id }).catch(() => {}) }} />}
  </>
}

const LOOK = { info: ['Announcement', MegaphoneSimple, 'text-info', ''], warning: ['Important', Warn, 'text-warn', '!border-warn/60'], urgent: ['Urgent', Siren, 'text-bad', '!border-bad !bg-none !bg-[#3a1116f5]'] } as const

function NoteCard({ note }: { note: Shown }) {
  const [title, Icon, colour, card] = note.kind === 'message' ? ['Message from the staff', ChatCircleText, 'text-chat', ''] as const : LOOK[note.style ?? 'info'] ?? LOOK.info
  return <div className={`drop glass flex max-w-[44rem] items-start gap-3.5 px-5 py-4 ${card}`}>
    <Icon weight="fill" className={`mt-0.5 size-6 shrink-0 ${colour}`} />
    <div className="min-w-0">
      <p className={`font-semibold ${colour}`}>{title}<span className="font-normal text-soft"> · {note.author}</span></p>
      <p className="mt-1 text-[1.2rem] leading-snug wrap-anywhere whitespace-pre-line">{note.text}</p>
    </div>
  </div>
}
