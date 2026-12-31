// Watchtower by marksmanx
import { existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { bad, missing } from './errors.ts'

export interface Token { text: string; start: number; end: number }
export interface Problem { line: number; level: 'error' | 'warn'; message: string }

/** Splits one config line as the server does: words, "quoted words", and # or // comments. */
export function tokenize(line: string): { tokens: Token[]; open: boolean } {
  const tokens: Token[] = []
  let i = 0
  while (i < line.length) {
    if (/\s/.test(line[i]!)) { i++; continue }
    if (line[i] === '#' || line.startsWith('//', i)) break
    const start = i
    if (line[i] === '"') {
      const end = line.indexOf('"', i + 1)
      if (end < 0) { tokens.push({ text: line.slice(i + 1), start, end: line.length }); return { tokens, open: true } }
      tokens.push({ text: line.slice(i + 1, end), start, end: end + 1 }); i = end + 1
    } else { while (i < line.length && !/\s/.test(line[i]!)) i++; tokens.push({ text: line.slice(start, i), start, end: i }) }
  }
  return { tokens, open: false }
}

const SETTERS = new Set(['set', 'sets', 'setr', 'seta'])
const COMMANDS = new Set([...SETTERS, 'ensure', 'start', 'stop', 'restart', 'exec', 'add_ace', 'remove_ace', 'add_principal', 'remove_principal', 'load_server_icon', 'endpoint_add_tcp', 'endpoint_add_udp', 'sv_hostname', 'sv_maxclients', 'refresh'])
const SECRET = /pass(word|wd)?|secret|token|api_?key|licen[sc]e_?key|_cle$|_key$|mot_de_passe|connection_string|webhook/i
export const MASK = '••••••••'

function secretAt(tokens: Token[]): Token | null {
  if (!tokens.length) return null
  const [name, value] = SETTERS.has(tokens[0]!.text.toLowerCase()) ? [tokens[1], tokens[2]] : [tokens[0], tokens[1]]
  if (!name || !value?.text) return null
  return SECRET.test(name.text) || /:\/\/[^\s/:]+:[^\s@]+@/.test(value.text) ? value : null
}
/** Hides the values of passwords and keys, for admins who may read but not edit. */
export function maskSecrets(text: string) {
  return text.split('\n').map((l) => { const s = secretAt(tokenize(l).tokens); return s ? `${l.slice(0, s.start)}"${MASK}"${l.slice(s.end)}` : l }).join('\n')
}

export function validate(name: string, text: string, resources: Set<string> | null): Problem[] {
  const out: Problem[] = [], seen = new Map<string, number>()
  text.split(/\r?\n/).forEach((line, i) => {
    const { tokens, open } = tokenize(line), n = i + 1
    if (!tokens.length) return
    if (open) out.push({ line: n, level: 'error', message: 'A quote is opened but never closed.' })
    if (line.includes(MASK)) out.push({ line: n, level: 'error', message: 'This hidden value would replace the real one. Type the real value.' })
    const cmd = tokens[0]!.text.toLowerCase()
    if (SETTERS.has(cmd)) {
      if (tokens.length < 3) out.push({ line: n, level: 'error', message: `"${cmd}" needs a name and a value.` })
      else {
        if (tokens.length > 3 && line[tokens[2]!.start] !== '"') out.push({ line: n, level: 'warn', message: 'Only the first word is kept. Put the value in quotes.' })
        const key = tokens[1]!.text.toLowerCase(), first = seen.get(key)
        if (first) out.push({ line: n, level: 'warn', message: `"${tokens[1]!.text}" is already set on line ${first}. The last one wins.` })
        seen.set(key, n)
      }
    } else if (cmd === 'ensure' || cmd === 'start') {
      const r = tokens[1]?.text
      if (!r) out.push({ line: n, level: 'error', message: `"${cmd}" needs a resource name.` })
      else {
        if (resources && !r.startsWith('[') && !resources.has(r)) out.push({ line: n, level: 'warn', message: `No resource named "${r}" was found.` })
        const first = seen.get(`ensure ${r}`)
        if (first) out.push({ line: n, level: 'warn', message: `"${r}" is already started on line ${first}.` })
        seen.set(`ensure ${r}`, n)
      }
    } else if (cmd.startsWith('endpoint_add_')) {
      const port = Number(/:(\d+)$/.exec(tokens[1]?.text ?? '')?.[1])
      if (!(port > 0 && port < 65536)) out.push({ line: n, level: 'error', message: 'Expected an address such as "127.0.0.1:30120".' })
    } else if (!COMMANDS.has(cmd) && !/^(sv_|6m_)/.test(cmd)) out.push({ line: n, level: 'warn', message: `Unknown command "${tokens[0]!.text}".` })
  })
  if (name === 'server.cfg' && !/^\s*endpoint_add_tcp\s/m.test(text)) out.push({ line: 1, level: 'warn', message: 'There is no endpoint_add_tcp line, so the server will use its default port.' })
  return out
}

const EDITABLE = ['server.cfg', 'config.cfg']
export class ConfigFiles {
  dir: () => string
  constructor(dir: () => string) { this.dir = dir }
  path(name: string) {
    if (!EDITABLE.includes(name)) throw missing('Config file')
    if (!this.dir()) throw bad('Choose the server folder first.', 'not_configured')
    return join(this.dir(), name)
  }
  list() { return this.dir() ? EDITABLE.filter((n) => existsSync(join(this.dir(), n))) : [] }
  read(name: string) {
    const p = this.path(name); if (!existsSync(p)) throw missing('Config file')
    return { name, text: readFileSync(p, 'utf8'), modifiedAt: statSync(p).mtimeMs }
  }
  /** Same line endings as before, and never a half-written file. */
  write(name: string, text: string) {
    const p = this.path(name), crlf = existsSync(p) && readFileSync(p, 'utf8').includes('\r\n')
    const body = text.replaceAll('\r\n', '\n'), tmp = `${p}.wt-tmp`
    writeFileSync(tmp, crlf ? body.replaceAll('\n', '\r\n') : body); renameSync(tmp, p)
  }

  /** Every cfg text the server reads, following "exec" inside the server folder. */
  #texts() {
    const out: string[] = [], done = new Set<string>()
    const visit = (f: string) => {
      if (done.has(f) || done.size > 20 || !/^[\w. -]+\.cfg$/i.test(f)) return
      done.add(f); const p = join(this.dir(), f); if (!existsSync(p)) return
      const text = readFileSync(p, 'utf8'); out.push(text)
      for (const l of text.split(/\r?\n/)) { const { tokens } = tokenize(l); if (tokens[0]?.text.toLowerCase() === 'exec' && tokens[1]) visit(tokens[1].text) }
    }
    if (this.dir()) { visit('config.cfg'); visit('server.cfg') }
    return out
  }
  convar(name: string): string | null {
    let found: string | null = null
    for (const t of this.#texts()) for (const l of t.split(/\r?\n/)) {
      const { tokens } = tokenize(l); if (!tokens.length) continue
      const [k, v] = SETTERS.has(tokens[0]!.text.toLowerCase()) ? [tokens[1], tokens[2]] : [tokens[0], tokens[1]]
      if (k?.text.toLowerCase() === name.toLowerCase() && v) found = v.text
    }
    return found
  }
  port() { return Number(/:(\d+)$/.exec(this.convar('endpoint_add_tcp') ?? '')?.[1] ?? 30120) }
  hostname() { return (this.convar('sv_hostname') ?? 'ZexM server').replace(/\^\d/g, '') }
  ensured() { const s = new Set<string>(); for (const t of this.#texts()) for (const l of t.split(/\r?\n/)) { const { tokens } = tokenize(l); if (/^(ensure|start)$/i.test(tokens[0]?.text ?? '') && tokens[1]) s.add(tokens[1].text) } return s }
}

/** Sets or adds one convar line, keeping the rest of the file as it is. */
export function withConvar(text: string, name: string, value: string) {
  const lines = text.split('\n'); let hit = false
  const next = lines.map((l) => { const { tokens } = tokenize(l); if (SETTERS.has(tokens[0]?.text.toLowerCase() ?? '') && tokens[1]?.text.toLowerCase() === name.toLowerCase() && tokens[2]) { hit = true; return `${l.slice(0, tokens[2].start)}${value}${l.slice(tokens[2].end)}` } return l })
  return hit ? next.join('\n') : `${text.replace(/\s*$/, '')}\nset ${name} ${value}\n`
}

export interface FoundResource { name: string; group: string; path: string; description: string; version: string }
export function scanResources(dir: string): FoundResource[] {
  const out: FoundResource[] = []
  const walk = (at: string, group: string, depth: number) => {
    if (depth > 6 || !existsSync(at)) return
    for (const e of readdirSync(at, { withFileTypes: true })) {
      if (!e.isDirectory()) continue
      const p = join(at, e.name)
      if (/^\[.*\]$/.test(e.name)) { walk(p, e.name.slice(1, -1), depth + 1); continue }
      const man = ['fxmanifest.lua', '__resource.lua'].map((f) => join(p, f)).find(existsSync); if (!man) continue
      const lua = readFileSync(man, 'utf8'), read = (k: string) => new RegExp(`^\\s*${k}\\s*\\(?\\s*(['"])(.*?)\\1`, 'm').exec(lua)?.[2] ?? ''
      out.push({ name: e.name, group, path: p, description: read('description').slice(0, 200), version: read('version').slice(0, 30) })
    }
  }
  if (dir) walk(join(dir, 'resources'), '', 0)
  return out.sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name))
}
