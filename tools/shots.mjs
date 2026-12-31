// Watchtower by marksmanx
// Pictures of every page of the demo: node tools/shots.mjs <out folder> [width] [height] [only,these]
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright'
const [out, w = 1440, h = 900, only] = process.argv.slice(2), base = 'http://127.0.0.1:40199'; mkdirSync(out, { recursive: true })
const b = await chromium.launch({ channel: 'msedge' }), p = await b.newPage({ viewport: { width: +w, height: +h } }), problems = []
p.on('console', (m) => m.type() === 'error' && problems.push(m.text())).on('pageerror', (e) => problems.push(`PAGE ${e.message}`))
// Live data can be held still, so that two pictures of one page match.
await p.addInitScript(() => { const d = Object.getOwnPropertyDescriptor(WebSocket.prototype, 'onmessage'); Object.defineProperty(WebSocket.prototype, 'onmessage', { set(f) { d.set.call(this, (e) => { if (!window.still) f(e) }) } }); const si = window.setInterval; window.setInterval = (f, ms) => si(() => { if (!window.still) f() }, ms) })
/** Every text against the real pixels behind it: the text is hidden, then the worst pixel of its box is taken. */
async function contrast(name) {
  await p.evaluate(() => { window.still = true; scrollTo(0, 0) })
  const items = await p.evaluate(() => { const out = [], tw = document.createTreeWalker(document.body, 4); while (tw.nextNode()) { const e = tw.currentNode.parentElement, t = tw.currentNode.data.trim(); if (!t || e.closest('.sr-only, dialog:not([open]), .hov, :disabled, option')) continue; const r = document.createRange(); r.selectNodeContents(tw.currentNode); const q = r.getBoundingClientRect(), c = getComputedStyle(e); if (q.width < 2 || q.top < 0 || q.bottom > innerHeight || q.right > innerWidth) continue; const hit = document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2); if (!hit || !(e.contains(hit) || hit.contains(e))) continue; out.push({ t: t.slice(0, 24), x: q.x, y: q.y, w: q.width, h: q.height, c: e.closest('svg') ? c.fill : c.color, big: parseFloat(c.fontSize) >= 18.6 && +c.fontWeight >= 600 }) } return out })
  const tag = await p.addStyleTag({ content: '*:not(svg *) { color: transparent !important; } svg { visibility: hidden !important; } ::placeholder { color: transparent !important } * { transition: none !important; animation: none !important }' }); await p.waitForTimeout(150); const img = (await p.screenshot()).toString('base64')
  const res = await p.evaluate(async ({ img, items }) => { const i = new Image(); i.src = `data:image/png;base64,${img}`; await i.decode(); const cv = document.createElement('canvas'); cv.width = i.width; cv.height = i.height; const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(i, 0, 0); const one = document.createElement('canvas').getContext('2d', { willReadFrequently: true }), lin = (v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4, L = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
    return items.map((t) => { one.fillStyle = '#000'; one.fillRect(0, 0, 1, 1); one.fillStyle = t.c; one.fillRect(0, 0, 1, 1); const f = L(...one.getImageData(0, 0, 1, 1).data), d = g.getImageData(t.x, t.y, Math.max(1, t.w), Math.max(1, t.h)).data; let m = 99; for (let k = 0; k < d.length; k += 28) { const q = k - k % 4, l = L(d[q], d[q + 1], d[q + 2]); m = Math.min(m, (Math.max(f, l) + 0.05) / (Math.min(f, l) + 0.05)) } return { ...t, m } }) }, { img, items })
  await tag.evaluate((e) => e.remove()); const low = res.filter((r) => r.m < (r.big ? 3 : 4.5)).sort((a, b) => a.m - b.m)
  console.log(`${name}: ${res.length} texts, lowest ${Math.min(...res.map((r) => r.m)).toFixed(2)}${low.length ? `, BELOW AA: ${low.slice(0, 6).map((l) => `"${l.t}" ${l.m.toFixed(1)}`).join(', ')}` : ''}`)
}
await p.goto(base); await p.getByLabel('Username').waitFor(); if (!only) await p.screenshot({ path: `${out}/login.png` })
await p.getByLabel('Username').fill('owner'); await p.getByLabel('Password').fill('demo-only-password'); await p.getByRole('button', { name: 'Sign in' }).click(); await p.locator('#main').waitFor()
const pages = { dashboard: '/', console: '/console', resources: '/resources', config: '/config', schedules: '/schedules', players: '/players', dossier: '/players/7?tab=warns', bans: '/bans?show=all', whitelist: '/whitelist', logs: '/logs', audit: '/logs?log=audit', discord: '/discord', backups: '/backups', diagnostics: '/diagnostics', admins: '/admins', settings: '/settings', setup: '/setup', install: '/setup?step=install' }
for (const [n, u] of Object.entries(pages)) {
  if (only && !only.split(',').includes(n)) continue
  await p.goto(base + u); await p.waitForTimeout(900); await p.screenshot({ path: `${out}/${n}.png`, fullPage: true })
  const wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (wide > 0) problems.push(`${n}: ${wide}px wider than the window`)
  if (!process.env.FAST) await contrast(n)
}
await b.close(); console.log(problems.length ? problems.join('\n') : 'No errors')
