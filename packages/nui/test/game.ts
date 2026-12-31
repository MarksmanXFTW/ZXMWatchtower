// Watchtower by marksmanx
// Opens the built page the way ZexM does, with an invented server behind it.
import { existsSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { chromium, type Page } from 'playwright'

const NUI = join(import.meta.dirname, '..', '..', '..', 'resource', 'watchtower', 'nui'), TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' }
export const people = [['Rosa Delgado', 4], ['Night Heron', 23], ['Kaz_92', 57], ['Vice Baron', 118], ['Ångström', 240], ['A very long player name that keeps going', 910]].map(([name, distance], i) => ({ id: i + 1, name, ping: 24 + i * 9, distance: i ? distance : 0, alive: i !== 3, frozen: i === 2, bucket: 0 }))
const self = { noclip: false, god: true, invisible: false, names: false, back: 2, bucket: 0, timeFrozen: false }
export const menu = {
  admin: 'rosa', master: true, permissions: [], templates: [{ id: 1, label: 'Cheating', reason: 'Using a cheat', duration_seconds: null }, { id: 2, label: 'Ramming', reason: 'Ramming other players on purpose', duration_seconds: 172800 }], favorites: [{ id: 1, admin_id: null, label: 'Police station', x: 1, y: 2, z: 3, heading: 0 }, { id: 2, admin_id: 1, label: 'Pier', x: 1, y: 2, z: 3, heading: 0 }],
  caps: { 'self.superjump': { state: 'missing', note: 'ZexM has no super jump function.' }, 'player.attack': { state: 'missing', note: 'In ZexM, a character made by a script does not fight.' }, 'player.drunk': { state: 'setting_off', setting: '6m_demarches 1' }, 'player.god': { state: 'ready' } },
  facts: { 2: { playerId: 2, warns: 2, bans: 0, playtime: 93_000 }, 4: { playerId: 4, warns: 1, bans: 1, playtime: 4000 }, 1: { playerId: 1, warns: 0, bans: 0, playtime: 900_000 } }, players: people, self, me: 1, server: 'Vice Nights RP',
}
export async function open(o: { width?: number; height?: number; backdrop?: string } = {}) {
  const browser = await chromium.launch({ channel: 'msedge' }), page = await browser.newPage({ viewport: { width: o.width ?? 1920, height: o.height ?? 1080 } }), calls: { name: string; data: any }[] = [], errors: string[] = [], answers: Record<string, (d: any) => unknown> = {}
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  await page.route('https://watchtower/**', async (r) => {
    const name = new URL(r.request().url()).pathname.slice(1)
    if (r.request().method() === 'POST') { const data = r.request().postDataJSON(); calls.push({ name, data }); return r.fulfill({ json: answers[name]?.(data) ?? (name === 'where' ? { x: 1.5, y: 2.5, z: 3.5, heading: 90 } : { ok: true, self }) }) }
    const f = join(NUI, name); if (!existsSync(f)) return r.fulfill({ status: 404 })
    await r.fulfill({ body: readFileSync(f), contentType: TYPES[extname(f)] ?? 'application/octet-stream' })
  })
  await page.goto('https://watchtower/index.html'); await page.evaluate(() => document.fonts.ready)
  if (o.backdrop) await page.addStyleTag({ content: `html { background: ${o.backdrop} !important; }` })
  const send = (action: string, data?: unknown) => page.evaluate((m) => window.postMessage(m, '*'), { action, data })
  return { page: page as Page, calls, errors, answers, send, actions: () => calls.filter((c) => c.name === 'action').map((c) => c.data), close: () => browser.close() }
}
