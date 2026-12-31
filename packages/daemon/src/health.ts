// Watchtower by marksmanx
import type { ConsoleLine } from '@watchtower/protocol'

/** Counts the script errors of each resource since it was last stopped, from the console. */
export class ResourceHealth {
  changed = false
  #by = new Map<string, { errors: number; last: string }>()
  of(name: string) { return this.#by.get(name) ?? { errors: 0, last: null } }
  clear() { if (this.#by.size) { this.#by.clear(); this.changed = true } }
  hear(l: ConsoleLine) {
    if (l.source === '>' || l.source === 'Watchtower') return
    const text = l.text.replace(/\u001b\[[\d;]*m|\^\d/g, '')
    // Not on "Started": an error while loading is written before that line.
    const gone = /^Stopp(?:ed|ing) resource \[?([\w.-]+)/i.exec(text); if (gone) { if (this.#by.delete(gone[1]!)) this.changed = true; return }
    if (l.level !== 'error' || /^\s|^stack traceback/i.test(text)) return   // the lines under an error belong to it
    const name = l.source && l.source !== '6M' ? l.source : /@([\w.-]+)\/[^\s:]+:\d+/.exec(text)?.[1]; if (!name) return
    this.#by.set(name, { errors: (this.#by.get(name)?.errors ?? 0) + 1, last: text.trim().slice(0, 300) }); this.changed = true
  }
}
