// Watchtower by marksmanx
// Colours for server.cfg and config.cfg. It splits a line where the server does (see packages/daemon/src/cfg.ts).
export type Kind = 'plain' | 'comment' | 'cmd' | 'key' | 'text' | 'value'
const SETTERS = /^set[sra]?$/i, COMMAND = /^(ensure|start|stop|restart|refresh|exec|add_ace|remove_ace|add_principal|remove_principal|load_server_icon|endpoint_add_(tcp|udp)|sv_hostname)$/i, VALUE = /^(-?\d+(\.\d+)?|true|false|on|off|(\d{1,3}\.){3}\d{1,3}(:\d+)?|\[[\da-f:]+\]:\d+)$/i
export function colour(line: string): [Kind, string][] {
  const out: [Kind, string][] = []; let words = 0, setter = false
  for (const [t] of line.matchAll(/\s+|(#|\/\/).*|"[^"]*"?|\S+/g)) {
    if (!t.trim()) out.push(['plain', t])
    else if (t[0] === '#' || t.startsWith('//')) out.push(['comment', t])
    else {
      const first = words++ === 0, bare = t.replace(/^"|"$/g, '')
      if (first) setter = SETTERS.test(t)
      if (first) out.push([setter || COMMAND.test(t) ? 'cmd' : 'key', t])
      else if (setter && words === 2) out.push(['key', t])
      else if (VALUE.test(bare)) out.push(...(t[0] === '"' ? [['text', '"'], ['value', bare], ...(t.length > 1 && t.endsWith('"') ? [['text', '"']] : [])] as [Kind, string][] : [['value', t]] as [Kind, string][]))
      else out.push([t[0] === '"' ? 'text' : 'key', t])
    }
  }
  return out
}
/** The two spaces that Tab writes or Shift+Tab takes away, for every line that the selection touches. */
export function indent(text: string, from: number, to: number, out: boolean): { start: number; end: number; put: string; from: number; to: number } {
  const start = text.lastIndexOf('\n', from - 1) + 1, last = to > from && text[to - 1] === '\n' ? to - 1 : to, nl = text.indexOf('\n', last), end = nl < 0 ? text.length : nl
  const lines = text.slice(start, end).split('\n'), next = lines.map((l) => (out ? l.replace(/^(\t| {1,2})/, '') : l && `  ${l}`)), put = next.join('\n'), head = next[0]!.length - lines[0]!.length
  return { start, end, put, from: Math.max(start, from + head), to: Math.max(start, to + put.length - (end - start)) }
}
