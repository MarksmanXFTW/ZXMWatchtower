// Watchtower by marksmanx
import { useEffect, useMemo, useRef, useState } from 'react'
import type { TelemetryPoint } from '@watchtower/protocol'
import { STALL } from './lib.ts'

const RANGES = [['15m', 15], ['1h', 60], ['6h', 360], ['24h', 1440]] as const, GAP = 190_000
const hm = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }), num = (v: number | null | undefined, unit: string, d = 0) => (v === null || v === undefined ? 'none' : `${v.toFixed(d)}${unit}`)
/** CPU and memory of the PC in percent on the left, players on the right, script delay in its own lane below. */
export function PerfChart({ data, max }: { data: TelemetryPoint[]; max: number | null }) {
  const [range, setRange] = useState<(typeof RANGES)[number][0]>('6h'), [[w, H], setSize] = useState([600, 236]), [at, setAt] = useState<number | null>(null), box = useRef<HTMLDivElement>(null)
  useEffect(() => { const o = new ResizeObserver(([e]) => setSize([Math.floor(e!.contentRect.width), Math.max(236, Math.floor(e!.contentRect.height))])); o.observe(box.current!); return () => o.disconnect() }, [])
  const mins = RANGES.find((r) => r[0] === range)![1], end = data.at(-1)!.at, start = end - mins * 60_000, T = H - 60, G = H - 44, L = 42, R = 30, pw = Math.max(80, w - L - R)
  // About 300 points at most: each keeps the average of its slice, and the longest stall.
  const pts = useMemo(() => {
    const step = Math.max(1, (mins * 60_000) / 300), m = new Map<number, TelemetryPoint[]>(); for (const p of data) if (p.at >= start) { const k = Math.floor(p.at / step); m.get(k)?.push(p) ?? m.set(k, [p]) }
    const avg = (l: (number | null | undefined)[]) => { const v = l.filter((x): x is number => typeof x === 'number'); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null }
    return [...m.values()].map((l) => ({ at: l.at(-1)!.at, cpu: avg(l.map((p) => p.hostCpu)), ram: avg(l.map((p) => p.hostMemory)), own: avg(l.map((p) => p.cpu)), on: l.at(-1)!.memory !== null || l.at(-1)!.delay !== null, delay: avg(l.map((p) => p.delay)), worst: l.reduce<number | null>((a, p) => (p.worst == null ? a : Math.max(a ?? 0, p.worst)), null), players: Math.max(...l.map((p) => p.players)) }))
  }, [data, mins])
  type P = (typeof pts)[number]
  const cap = Math.max(4, Math.ceil(Math.max(max ?? 0, ...pts.map((p) => p.players)) / 4) * 4), dcap = 100
  const x = (t: number) => L + ((t - start) / (end - start)) * pw, y = (v: number) => 8 + (1 - v / 100) * (T - 8), yp = (v: number) => 8 + (1 - v / cap) * (T - 8), yt = (v: number) => H - 18 - Math.min(1, v / dcap) * (H - 18 - G)
  const runs = (f: (p: P) => number | null) => { const out: [number, number][][] = []; let last = 0; for (const p of pts) { const v = f(p); if (v === null) { last = 0; continue } if (!last || p.at - last > Math.max(GAP, (mins * 60_000) / 100)) out.push([]); out.at(-1)!.push([x(p.at), v]); last = p.at } return out }
  const line = (f: (p: P) => number | null) => runs(f).map((r) => r.map(([a, b], i) => `${i ? 'L' : 'M'}${a.toFixed(1)} ${b.toFixed(1)}`).join('') + (r.length === 1 ? 'h1' : '')).join(''), area = (f: (p: P) => number | null) => runs(f).map((r) => `M${r[0]![0].toFixed(1)} ${T}${r.map(([a, b]) => `L${a.toFixed(1)} ${b.toFixed(1)}`).join('')}L${r.at(-1)![0].toFixed(1)} ${T}Z`).join('')
  const cpu = (p: P) => (p.cpu === null ? null : y(p.cpu)), ram = (p: P) => (p.ram === null ? null : y(p.ram)), ppl = (p: P) => (p.on ? yp(p.players) : null), tick = (p: P) => { const v = p.worst ?? p.delay; return v === null ? null : yt(v) }
  const i = at === null ? null : Math.min(at, pts.length - 1), h = i === null ? null : pts[i], hx = h ? x(h.at) : 0, last = pts.at(-1)
  const near = (px: number) => { let b = 0; pts.forEach((p, k) => { if (Math.abs(x(p.at) - px) < Math.abs(x(pts[b]!.at) - px)) b = k }); return b }
  const say = (p: P) => `${hm(p.at)}: CPU ${num(p.cpu, ' percent')}, memory ${num(p.ram, ' percent')}, ${p.on ? `${p.players} players, script delay ${num(p.delay, ' milliseconds', 1)}` : 'server offline'}`
  return <>
    <header className="ph"><h2>Performance and players</h2><ul className="legend"><li data-s="cpu">Host CPU</li><li data-s="ram">Host memory</li><li data-s="ppl">Players (right)</li><li data-s="tick">Script delay</li></ul>
      <div className="seg sm" role="group" aria-label="Time range">{RANGES.map(([r]) => <button type="button" key={r} aria-pressed={range === r} onClick={() => { setRange(r); setAt(null) }}>{r}</button>)}</div></header>
    <div ref={box} className="chart" tabIndex={0} role="img" aria-label={`Performance, last ${range}. ${last ? `Now, ${say(last)}` : ''}. Use the arrow keys to read earlier values.`}
      onPointerMove={(e) => { const b = e.currentTarget.getBoundingClientRect(); setAt(near(((e.clientX - b.left) * w) / b.width)) }} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)}
      onKeyDown={(e) => { if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return; e.preventDefault(); setAt(Math.max(0, Math.min(pts.length - 1, (i ?? pts.length - 1) + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 10 : 1)))) }}>
      <svg width={w} height={H} aria-hidden>
        {[0, 25, 50, 75, 100].map((v) => <g key={v}><line x1={L} x2={L + pw} y1={y(v)} y2={y(v)} className="gl" />{v % 50 === 0 && <><text x={L - 6} y={y(v) + 4} textAnchor="end">{v}%</text><text x={L + pw + 6} y={y(v) + 4}>{(v / 100) * cap}</text></>}</g>)}
        <path d={area(ram)} className="f-ram" /><path d={area(cpu)} className="f-cpu" /><path d={line(ram)} className="s-ram" /><path d={line(cpu)} className="s-cpu" /><path d={line(ppl)} className="s-ppl" />
        <line x1={L} x2={L + pw} y1={H - 18} y2={H - 18} className="gl" /><line x1={L} x2={L + pw} y1={yt(STALL)} y2={yt(STALL)} className="lim" /><text x={L - 6} y={G + 16} textAnchor="end">ms</text><path d={line(tick)} className="s-tick" />
        {[0, 0.25, 0.5, 0.75, 1].map((f) => <text key={f} x={L + f * pw} y={H - 3} textAnchor={f === 0 ? 'start' : f === 1 ? 'end' : 'middle'}>{hm(start + f * (end - start))}</text>)}
        {h && <><line x1={hx} x2={hx} y1={8} y2={H - 18} className="crossline" />{([[cpu(h), 'cpu'], [ram(h), 'ram'], [ppl(h), 'ppl']] as const).map(([v, c]) => v !== null && <circle key={c} cx={hx} cy={v} r={4} className={`d-${c}`} />)}</>}
      </svg>
      {h && <div className="tip" style={hx > w * 0.6 ? { right: w - hx + 12 } : { left: hx + 12 }}><b>{hm(h.at)}</b><span data-s="cpu">Host CPU<em>{num(h.cpu, '%')}</em></span><span data-s="ram">Memory<em>{num(h.ram, '%')}</em></span><span data-s="ppl">Players<em>{h.on ? h.players : 'offline'}</em></span><span data-s="tick">Delay<em>{h.on ? num(h.delay, ' ms', 1) : 'offline'}</em></span>{h.worst !== null && <span data-s="tick">Longest<em>{num(h.worst, ' ms')}</em></span>}{h.own !== null && <span data-s="cpu">ZexM CPU<em>{num(h.own, '%')}</em></span>}</div>}
      <p className="sr-only" aria-live="polite">{h ? say(h) : ''}</p>
    </div></>
}
