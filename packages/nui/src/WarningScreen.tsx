// Watchtower by marksmanx
import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Warning as Icon } from '@phosphor-icons/react'
import type { Warning } from './game.ts'

/** Covers the game until Space, or the button, has been held long enough. The server measures the time too. */
export function WarningScreen({ warning, done }: { warning: Warning; done: () => void }) {
  const [held, setHeld] = useState(0), holding = useRef<number | null>(null), over = useRef(false), box = useRef<HTMLButtonElement>(null)
  const ms = Math.max(1, warning.seconds) * 1000
  const start = () => { holding.current ??= performance.now() }, stop = () => { holding.current = null; if (!over.current) setHeld(0) }
  useEffect(() => {
    box.current?.focus()
    const t = setInterval(() => {
      if (holding.current === null || over.current) return
      const h = performance.now() - holding.current
      if (h >= ms + 300) { over.current = true; done() } else setHeld(Math.min(1, h / ms))
    }, 33)
    const down = (e: KeyboardEvent) => { if (e.code === 'Space') { e.preventDefault(); start() } }, up = (e: KeyboardEvent) => { if (e.code === 'Space') stop() }
    addEventListener('keydown', down); addEventListener('keyup', up); addEventListener('blur', stop); addEventListener('pointerup', stop)
    return () => { clearInterval(t); removeEventListener('keydown', down); removeEventListener('keyup', up); removeEventListener('blur', stop); removeEventListener('pointerup', stop) }
  }, [])
  const left = Math.ceil(ms * (1 - held) / 1000)
  return <div role="alertdialog" aria-labelledby="w-title" aria-describedby="w-reason" className="fixed inset-0 z-20 grid place-items-center bg-[#09090bf0] p-10">
    <div className="drop glass w-full max-w-[44rem] p-9">
      <Icon weight="fill" className="size-12 text-warn" />
      <h1 id="w-title" className="title mt-4 text-[2.4rem]">You have been warned</h1>
      <p id="w-reason" className="mt-6 rounded-control border border-line bg-raised px-6 py-5 text-[1.5rem] leading-snug font-medium wrap-anywhere whitespace-pre-line">{warning.reason}</p>
      <p className="mt-4 text-soft">By {warning.author} · <span className="font-mono">{warning.publicId}</span>{warning.more > 0 && ` · ${warning.more} more after this one`}</p>
      <button ref={box} onPointerDown={start} className="relative mt-8 flex w-full items-center justify-center gap-3 overflow-hidden rounded-control border border-rim bg-lift px-8 py-3.5 text-[1.15rem] font-semibold outline-none">
        <span aria-hidden className="absolute inset-0 origin-left bg-accent" style={{ transform: `scaleX(${held})` }} />
        {/* The label is drawn twice, so it stays readable on both sides of the filling edge. */}
        <span className="relative flex items-center gap-3">{held ? `Keep holding, ${left} s` : 'Hold Space to accept'}<ArrowRight weight="bold" /></span>
        <span aria-hidden className="absolute inset-0 flex items-center justify-center gap-3 text-canvas" style={{ clipPath: `inset(0 ${(1 - held) * 100}% 0 0)` }}>{held ? `Keep holding, ${left} s` : 'Hold Space to accept'}<ArrowRight weight="bold" /></span>
      </button>
      <p className="mt-4 text-soft">You can move again after you accept.</p>
    </div>
  </div>
}
