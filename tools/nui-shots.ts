// Watchtower by marksmanx
// node tools/nui-shots.ts <out folder> : pictures of the in-game page over a bright and a dark scene.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { menu, open } from '../packages/nui/test/game.ts'
const out = process.argv[2]!; mkdirSync(out, { recursive: true })
const day = 'linear-gradient(#8fd0f5, #ffe3c2 55%, #d9c39a 56%, #f4e6c4)', night = 'linear-gradient(#1a1033, #ff7f6b 54%, #14101f 55%, #2b2340)'
const run = async (o: { width: number; height: number; backdrop: string }, tag: string, steps: [string, (g: Awaited<ReturnType<typeof open>>) => Promise<unknown>][]) => {
  const g = await open(o)
  for (const [name, f] of steps) { await f(g); await g.page.waitForTimeout(400); await g.page.screenshot({ path: join(out, `${tag}-${name}.png`) }); const wide = await g.page.evaluate(() => [...document.querySelectorAll('section, [role=alertdialog]')].filter((e) => e.scrollWidth > e.clientWidth + 1).length); if (wide) console.log(tag, name, 'overflows') }
  console.log(tag, g.errors.length ? g.errors : 'no errors'); await g.close()
}
const click = (name: string | RegExp) => (g: any) => g.page.getByRole('button', { name }).first().click({ force: true })
const flow: Parameters<typeof run>[2] = [
  ['root', (g) => g.send('menu', menu)], ['players', click('Players')], ['person', click(/Night Heron/)], ['ban', click(/^Ban/)], ['ban-error', (g) => g.page.keyboard.press('Control+Enter')],
  ['self', async (g) => { await g.send('menu', menu); for (let i = 0; i < 3; i++) await g.page.locator('header button').first().click(); await click('Yourself')(g); await click('Super jump')(g) }],
  ['vehicles', async (g) => { await g.page.keyboard.press('Backspace'); await click('Vehicles')(g); await click('Spawn by name')(g); await g.page.keyboard.type('el') }],
  ['teleport', async (g) => { for (let i = 0; i < 4; i++) await g.page.keyboard.press('Backspace'); await click('Teleport')(g) }],
  ['announce', async (g) => { await g.page.keyboard.press('Backspace'); await click('Everyone')(g); await g.page.getByRole('button', { name: 'Announcement' }).click({ force: true }) }],
  ['notes', async (g) => { await g.send('close'); await g.send('announce', { text: 'The server restarts in 10 minutes. Park your vehicles.', author: 'rosa', style: 'info' }); await g.send('announce', { text: 'Storm on the coast. Bring your boats in.', author: 'rosa', style: 'warning' }); await g.send('announce', { text: 'The server restarts in 1 minute.', author: 'Watchtower', style: 'urgent' }); await g.send('message', { text: 'Please move your truck away from the hospital entrance.', author: 'rosa' }) }],
  ['warn', async (g) => { await g.send('warn', { id: 1, publicId: 'WT-WARN-4H7KQ', reason: 'Ramming other players on purpose at the Vice City pier. Next time is a ban.', author: 'rosa', seconds: 5, more: 1 }) }],
  ['warn-held', async (g) => { await g.page.keyboard.down('Space'); await g.page.waitForTimeout(1900) }],
]
await Promise.all([run({ width: 1920, height: 1080, backdrop: day }, 'day', flow), run({ width: 1280, height: 720, backdrop: night }, 'night', flow)])
