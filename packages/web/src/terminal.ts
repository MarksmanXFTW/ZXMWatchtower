// Watchtower by marksmanx
/** Turns one console line into coloured pieces: the ANSI codes of the server first, then the meaning of the plain text. */
export type Kind = 'time' | 'info' | 'warn' | 'error' | 'ok' | 'chat' | 'res' | 'file' | 'id' | 'url'
export interface Ink { fg?: string; bg?: string; bold?: boolean; dim?: boolean; italic?: boolean; under?: boolean }
export interface Piece extends Ink { text: string; kind?: Kind; hit?: boolean }
export type Group = 'error' | 'warn' | 'script' | 'chat' | 'system'
export interface TermLine { seq: number; at: number; level: 'info' | 'warn' | 'error'; source: string; text: string }

const NAMES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'], CARET: Record<string, string> = { 1: 'red', 2: 'green', 3: 'yellow', 4: 'blue', 5: 'cyan', 6: 'magenta', 8: 'red', 9: 'magenta' }
const named = (n: string) => `var(--ansi-${n})`, hex = (v: number) => Math.max(0, Math.min(255, v | 0))
/** The 256-colour table: 16 named, a 6x6x6 cube, 24 greys. */
function indexed(n: number): string | undefined {
  if (!(n >= 0 && n < 256)) return undefined
  if (n < 16) return named(NAMES[n % 8]!)
  if (n > 231) { const g = 8 + (n - 232) * 10; return `rgb(${g} ${g} ${g})` }
  const c = [Math.floor((n - 16) / 36), Math.floor((n - 16) / 6) % 6, (n - 16) % 6].map((x) => x ? 55 + x * 40 : 0); return `rgb(${c.join(' ')})`
}
function apply(ink: Ink, codes: number[]): Ink {
  let s = { ...ink }
  for (let i = 0; i < codes.length; i++) {
    const n = codes[i]!
    if (n === 0) s = {}
    else if (n === 1) s.bold = true; else if (n === 2) s.dim = true; else if (n === 3) s.italic = true; else if (n === 4) s.under = true
    else if (n === 22) { s.bold = false; s.dim = false } else if (n === 23) s.italic = false; else if (n === 24) s.under = false
    else if (n === 39) s.fg = undefined; else if (n === 49) s.bg = undefined
    else if (n === 38 || n === 48) {
      const c = codes[i + 1] === 5 ? indexed(codes[i + 2]!) : codes[i + 1] === 2 ? `rgb(${hex(codes[i + 2]!)} ${hex(codes[i + 3]!)} ${hex(codes[i + 4]!)})` : undefined
      i += codes[i + 1] === 5 ? 2 : codes[i + 1] === 2 ? 4 : 0; if (n === 38) s.fg = c; else s.bg = c
    } else if (n >= 30 && n < 38 || n >= 90 && n < 98) s.fg = named(NAMES[n % 10]!)
    else if (n >= 40 && n < 48 || n >= 100 && n < 108) s.bg = named(NAMES[n % 10]!)
  }
  return s
}
/** Colour codes become styles; every other terminal code (cursor moves, titles) is dropped. */
export function ansi(raw: string): Piece[] {
  const out: Piece[] = []; let ink: Ink = {}, last = 0
  const push = (text: string) => { if (text) out.push({ text, ...ink }) }
  for (const m of raw.matchAll(/\u001b\[([\d;]*)m|\u001b\[[\d;?]*[A-Za-z]|\u001b\][^\u0007]*(?:\u0007|$)|\^([0-9])/g)) {
    push(raw.slice(last, m.index)); last = m.index + m[0].length
    if (m[1] !== undefined) ink = apply(ink, m[1].split(';').map(Number)); else if (m[2]) ink = CARET[m[2]] ? { fg: named(CARET[m[2]]!) } : {}
  }
  push(raw.slice(last)); return out
}
export const plain = (raw: string) => ansi(raw).map((p) => p.text).join('')

const TAGS: Record<string, Kind> = { info: 'info', warn: 'warn', warning: 'warn', error: 'error', fatal: 'error', success: 'ok', script: 'ok', ok: 'ok', chat: 'chat' }
const RULES: [RegExp, (m: RegExpExecArray, res: Set<string>) => Kind | undefined][] = [
  [/\bhttps?:\/\/[^\s"')]+/g, () => 'url'],
  [/\b\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?Z?|\b\d\d:\d\d:\d\d\b/g, () => 'time'],
  [/\[([\w-]+)\]/g, (m, res) => TAGS[m[1]!.toLowerCase()] ?? (res.has(m[1]!) ? 'res' : undefined)],
  [/@?[\w./-]+\.(?:lua|js|ts):\d+/g, () => 'file'],
  [/\b(?:license|net|discord|steam):[\w]+|\bWT-(?:BAN|WARN)-\w+/g, () => 'id'],
]
/** `find` marks the matches. The text of the pieces is always the text of the line, without its codes. */
export function pieces(raw: string, resources: Set<string>, find?: RegExp | null): Piece[] {
  const base = ansi(raw), text = base.map((p) => p.text).join(''), kinds: { a: number; b: number; kind: Kind }[] = [], hits: [number, number][] = [], cuts = new Set([0, text.length])
  for (const [re, f] of RULES) for (const m of text.matchAll(re)) { const kind = f(m as RegExpExecArray, resources), a = m.index, b = a + m[0].length; if (kind && !kinds.some((k) => a < k.b && b > k.a)) { kinds.push({ a, b, kind }); cuts.add(a).add(b) } }
  if (find) for (const m of text.matchAll(find)) if (m[0]) { hits.push([m.index, m.index + m[0].length]); cuts.add(m.index).add(m.index + m[0].length); if (hits.length > 200) break }
  let at = 0; const spans = base.map((p) => { const a = at; at += p.text.length; cuts.add(at); return { a, b: at, p } })
  const c = [...cuts].sort((x, y) => x - y), out: Piece[] = []
  for (let i = 0, s = 0; i < c.length - 1; i++) {
    const a = c[i]!, b = c[i + 1]!; while (spans[s] && spans[s]!.b <= a) s++
    out.push({ ...spans[s]?.p, text: text.slice(a, b), kind: kinds.find((k) => a >= k.a && b <= k.b)?.kind, hit: hits.some(([x, y]) => a >= x && b <= y) || undefined })
  }
  return out
}
export function groupOf(l: TermLine, resources: Set<string>): Group {
  const t = plain(l.text)
  if (l.level === 'error' || /\[(error|fatal)\]|^\s*stack traceback|^\s+(\[C\]|@?[\w./-]+\.(lua|js):\d+)/i.test(t)) return 'error'
  if (l.level === 'warn' || /\[warn(ing)?\]/i.test(t)) return 'warn'
  if (/\[chat\]/i.test(t) || l.source === 'chat') return 'chat'
  return resources.has(l.source) || /\[script\]/i.test(t) ? 'script' : 'system'
}
/** A search typed by a person: null when empty, an error message when the expression is not valid. */
export function searcher(q: string, regex: boolean): { re: RegExp | null; error?: string } {
  if (!q) return { re: null }
  try { return { re: new RegExp(regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi') } } catch (e) { return { re: null, error: (e as Error).message.replace(/^Invalid regular expression: /, '') } }
}
