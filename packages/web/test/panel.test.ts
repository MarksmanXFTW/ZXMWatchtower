// Watchtower by marksmanx
// Drives the built panel in the browser that comes with Windows, against a daemon with a fake game server and a fake resource.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { createApp } from '../../daemon/src/app.ts'
import { FakeResource, PASSWORD, fakeServerDir, temp, until } from '../../daemon/test/helpers.ts'

const built = existsSync(join(import.meta.dirname, '..', 'dist', 'index.html'))
let browser: Browser | null = null; try { browser = built ? await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined }) : null } catch { /* skipped below */ }
const skip = browser ? false : built ? 'no browser' : 'build the panel first'
const t = temp(), errors: string[] = []; let wt: Awaited<ReturnType<typeof createApp>>, base = '', dir = '', p: Page, fake: FakeResource
const LIC = `license:${'ab'.repeat(20)}`
const signIn = async (page: Page, user: string, pass: string) => { await page.getByLabel('Username').fill(user); await page.getByLabel('Password').fill(pass); await page.getByRole('button', { name: 'Sign in' }).click() }
before(async () => {
  if (skip) return
  wt = await createApp({ dataDir: join(t.dir, 'data'), host: '127.0.0.1', port: 0 }); base = await wt.listen(); dir = fakeServerDir(t.dir)
  p = await browser!.newPage(); p.setDefaultTimeout(6000); p.on('pageerror', (e) => errors.push(e.message))
})
after(async () => { await browser?.close(); await fake?.stop(); await wt?.close(); t.clean() })

test('first start: claim with the PIN, choose a server, see what will change', { skip }, async () => {
  await p.goto(base); await p.getByLabel('PIN').fill('00000000'); await p.getByLabel('Username').fill('owner'); await p.getByLabel('Password').fill(PASSWORD)
  await p.getByRole('button', { name: 'Create the master account' }).click(); await p.getByRole('alert').or(p.getByText(/PIN is/)).first().waitFor()
  await p.getByLabel('PIN').fill(wt.auth.newPin()); await p.getByRole('button', { name: 'Create the master account' }).click()
  await p.getByRole('heading', { name: 'Choose a server' }).waitFor(); await p.getByLabel('Server folder').fill(dir); await p.getByRole('button', { name: 'Use', exact: true }).click()
  await p.getByRole('heading', { name: 'Connect the game' }).waitFor(); await p.getByText('ensure watchtower').waitFor(); assert.ok(!readFileSync(join(dir, 'server.cfg'), 'utf8').includes('watchtower'), 'nothing changes before approval')
  await p.getByRole('button', { name: 'Apply', exact: true }).click(); await p.getByText('Done.').waitFor(); assert.match(readFileSync(join(dir, 'server.cfg'), 'utf8'), /ensure watchtower/)
  await p.getByRole('button', { name: 'Open the panel' }).click(); await p.getByRole('heading', { name: 'Dashboard' }).waitFor()
})
test('a player joins and shows up without a reload; warn, note and ban from their page', { skip }, async () => {
  fake = new FakeResource(base, readFileSync(join(t.dir, 'data', 'bridge.token'), 'utf8').trim()); await fake.start()
  await fake.events({ type: 'join', id: 4, name: 'Mallory', identifiers: [LIC], at: Date.now() }); await p.getByRole('link', { name: /Mallory/ }).first().click()
  await p.getByRole('heading', { name: 'Mallory' }).waitFor()
  await p.getByRole('button', { name: 'Warn', exact: true }).click(); await p.getByRole('dialog').getByLabel('Reason').fill('Be nice'); await p.getByRole('dialog').getByRole('button', { name: 'Warn' }).click(); await p.getByRole('tab', { name: /Warnings/ }).or(p.getByRole('button', { name: /^Warnings/ })).first().click(); await p.getByText('Be nice').first().waitFor()
  await until(() => fake.orders.some((o) => o.type === 'warn' && o.data.serverId === 4))
  await p.getByRole('button', { name: 'Ban', exact: true }).click(); const d = p.getByRole('dialog'); await d.getByLabel('Reason', { exact: true }).fill('<img src=x onerror=alert(1)>'); await d.getByRole('button', { name: 'Ban', exact: true }).click(); await p.getByText('WT-BAN-').first().waitFor()
  const r = await fake.call('/connect', { name: 'Mallory', identifiers: [LIC] }); assert.equal(r.data.allow, false); assert.match(r.data.message, /WT-BAN-/)
  await p.goto(`${base}/bans`); await p.getByText('<img src=x onerror=alert(1)>').first().waitFor()   // shown as text
  await p.getByRole('button', { name: 'Lift ban' }).click(); await p.getByRole('dialog').getByLabel('Reason').fill('Test over'); await p.getByRole('dialog').getByRole('button', { name: 'Lift ban' }).click(); await p.getByText('Nobody is banned').waitFor()
  assert.equal((await fake.call('/connect', { name: 'Mallory', identifiers: [LIC] })).data.allow, true)
})
test('Ctrl+K finds players and pages with the keyboard', { skip }, async () => {
  await p.keyboard.press('Control+k'); await p.getByRole('combobox', { name: 'Find a player or page' }).fill('mall'); await p.getByRole('option', { name: /^Mallory/ }).waitFor(); await p.keyboard.press('Enter'); await p.getByRole('heading', { name: 'Mallory' }).waitFor()
  await p.keyboard.press('Control+k'); await p.keyboard.type('config'); await p.keyboard.press('Enter'); await p.getByRole('heading', { name: 'Config' }).waitFor()
})
test('Ctrl+K moderates from any page: a warning reaches the right player', { skip }, async () => {
  await fake.events({ type: 'join', id: 5, name: 'Trent', identifiers: [`license:${'cd'.repeat(20)}`], at: Date.now() }, { type: 'join', id: 6, name: 'Tristan', identifiers: [`license:${'ef'.repeat(20)}`], at: Date.now() })
  await p.goto(`${base}/config`); await p.getByRole('heading', { name: 'Config' }).waitFor(); await p.keyboard.press('Control+k'); await p.keyboard.type('warn tris'); await p.getByRole('option', { name: /Warn Tristan/ }).waitFor(); await p.keyboard.press('Enter')
  const d = p.getByRole('dialog', { name: 'Warn Tristan' }); await d.getByLabel('Reason').fill('From anywhere'); await d.getByRole('button', { name: 'Warn' }).click(); await until(() => fake.orders.some((o) => o.type === 'warn' && o.data.serverId === 6))
})
test('Ctrl+K never offers a person of an earlier search, even for a very quick Enter', { skip }, async () => {
  await p.keyboard.press('Control+k'); const box = p.getByRole('combobox', { name: 'Find a player or page' }); await box.fill('ban tris'); await p.getByRole('option', { name: /Ban Tristan/ }).waitFor()
  await box.fill('ban tren'); assert.equal(await p.getByRole('option', { name: /Tristan/ }).count(), 0); await p.getByRole('option', { name: /Ban Trent/ }).waitFor(); await p.keyboard.press('Escape')
})
test('players: sort, filter, choose several and kick them in one go', { skip }, async () => {
  await p.goto(`${base}/players`); const names = () => p.locator('tbody tr').evaluateAll((r) => r.map((x) => ['Mallory', 'Trent', 'Tristan'].find((n) => x.textContent!.includes(n)))); await p.locator('tbody tr').nth(2).waitFor()
  await p.getByRole('columnheader', { name: 'Player' }).getByRole('button').click(); await until(async () => (await names()).join() === 'Mallory,Trent,Tristan'); await p.getByRole('columnheader', { name: 'Player' }).getByRole('button').click(); await until(async () => (await names()).join() === 'Tristan,Trent,Mallory')
  await p.getByRole('button', { name: /^Warned/ }).click(); await until(async () => !(await names()).includes('Trent')); await p.getByRole('button', { name: /^Warned/ }).click(); await until(async () => (await names()).length === 3)
  await p.getByLabel('Select Trent').click(); await p.getByLabel('Select Tristan').click(); await p.getByRole('button', { name: 'Kick 2' }).click(); const d = p.getByRole('dialog'); await d.getByLabel('Reason').fill('Both of you'); await d.getByRole('button', { name: /^Kick/ }).click()
  await until(() => [5, 6].every((id) => fake.orders.some((o) => o.type === 'kick' && o.data.serverId === id)))
})
test('the measurements of the PC stay on every page while the server is stopped', { skip }, async () => {
  for (const u of ['', 'logs']) { await p.goto(`${base}/${u}`); const k = p.locator('.kpis'); for (const n of ['Server', 'Players', 'Host CPU', 'Host memory', 'Script delay', 'Active bans']) await k.getByText(n, { exact: true }).waitFor(); await until(async () => /\d\s*%/.test(await k.innerText()) && /GB/.test(await k.innerText())) }
})
test('config: a mistake is marked, a good change is reviewed and saved', { skip }, async () => {
  await p.goto(`${base}/config`); const e = p.getByRole('textbox', { name: 'server.cfg' }); await e.waitFor(); assert.ok(!(await e.inputValue()).includes('6m_unused')); const old = await e.inputValue()
  await e.fill(`${old}\nset broken "never closed\n`); await p.getByText(/Line \d+/).first().waitFor()
  await e.fill(`${old}\nset wt_test 1\n`); await p.waitForTimeout(700); await p.getByRole('button', { name: 'Review and save' }).click(); await p.getByRole('dialog').getByText('set wt_test 1').waitFor(); await p.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click()
  await until(() => readFileSync(join(dir, 'server.cfg'), 'utf8').includes('set wt_test 1')); await p.getByRole('dialog').waitFor({ state: 'hidden' })
})
test('config: Tab indents, Shift+Tab takes it back, Ctrl+Z undoes, and Esc then Tab leaves', { skip }, async () => {
  await p.goto(`${base}/config`); const e = p.getByRole('textbox', { name: 'server.cfg' }), press = (k: string) => p.keyboard.press(k); await e.waitFor(); const old = await e.inputValue(); await e.focus(); await press('Control+Home')
  await press('Tab'); assert.equal(await e.inputValue(), `  ${old}`); await press('Shift+Tab'); assert.equal(await e.inputValue(), old); await press('Tab'); await press('Control+z'); assert.equal(await e.inputValue(), old)
  assert.equal(await p.locator('.paint').evaluate((x) => [...x.children].map((l) => l.textContent).join('\n')), old, 'the coloured copy is the same text'); await press('Escape'); await press('Tab'); assert.ok(!(await e.evaluate((x) => x === document.activeElement)))
})
test('dialogs are in the middle of the window, large and small', { skip }, async () => {
  const middle = async () => { await p.waitForTimeout(300); const r = await p.locator('dialog[open]').evaluate((d) => { const r = d.getBoundingClientRect(); return { top: r.top, bottom: innerHeight - r.bottom, h: r.height / innerHeight } }); assert.ok(Math.abs(r.top - r.bottom) < 2 && r.top > 20 && r.h < 0.86, JSON.stringify(r)); await p.keyboard.press('Escape') }
  await p.goto(`${base}/admins`); await p.getByRole('button', { name: 'New admin' }).click(); await middle(); await p.getByRole('button', { name: 'Edit' }).first().click(); await middle(); await p.goto(`${base}/bans`); await p.getByRole('button', { name: 'New ban' }).click(); await middle()
})
test('player page: offline tools say why, and a tab starts its own action', { skip }, async () => {
  await fake.events({ type: 'leave', id: 6, reason: 'Quit', at: Date.now() }); await p.goto(`${base}/players?q=Tristan`); await p.getByRole('link', { name: 'Tristan' }).click(); await p.getByRole('heading', { name: 'Tristan' }).waitFor(); const heal = p.getByRole('button', { name: 'Heal' }); await until(async () => await heal.isDisabled()); assert.equal(await heal.getAttribute('title'), 'Player is offline')
  await p.getByRole('tab', { name: /Staff notes/ }).click(); await p.getByRole('button', { name: 'Add staff note' }).click(); await p.getByLabel('New note').fill('Seen twice'); await p.getByRole('button', { name: 'Add note' }).click(); await p.getByText('Seen twice').waitFor(); await p.getByRole('tab', { name: 'Staff notes 1' }).waitFor()
  await p.getByRole('tab', { name: /Bans/ }).click(); await p.getByRole('button', { name: 'Issue ban' }).click(); await p.getByRole('dialog', { name: 'Ban Tristan' }).waitFor(); await p.keyboard.press('Escape')
})
test('settings: one tab at a time, and no list of game features', { skip }, async () => {
  await p.goto(`${base}/settings`); await p.getByText('Address players connect to').waitFor(); await p.getByRole('tab', { name: 'Moderation' }).click(); await p.getByLabel('Appeal address').fill('https://example.com/appeal'); await p.getByRole('button', { name: 'Save' }).click(); await until(() => wt.settings.value.moderation.appealUrl === 'https://example.com/appeal')
  await p.getByRole('tab', { name: 'Account and security' }).click(); await p.getByLabel('Current password').waitFor(); assert.equal(await p.getByText('Game features').count(), 0)
})
test('a limited admin chooses a password and sees only what they may use', { skip }, async () => {
  await p.goto(`${base}/admins`); await p.getByRole('button', { name: 'New admin' }).click(); const d = p.getByRole('dialog'); await d.getByLabel('Username').fill('modo'); const made = await d.getByLabel('Temporary password').inputValue(); await d.getByRole('button', { name: 'Make a new password' }).click(); assert.notEqual(await d.getByLabel('Temporary password').inputValue(), made); await d.getByLabel('Temporary password').fill('temporary-123')
  const all = d.getByLabel('Select all: Bans'); await d.getByRole('button', { name: 'Moderator' }).click(); assert.ok(await all.evaluate((e) => (e as HTMLInputElement).indeterminate)); await all.click(); assert.ok(await d.getByLabel('Revoke bans').isChecked()); assert.equal(await d.getByRole('button', { name: 'Custom' }).getAttribute('aria-pressed'), 'true'); await d.getByRole('button', { name: 'Moderator' }).click(); assert.ok(!(await d.getByLabel('Revoke bans').isChecked()))
  assert.ok(await d.getByRole('button', { name: 'Create admin' }).evaluate((e) => { const r = e.getBoundingClientRect(); return r.bottom <= innerHeight && document.elementFromPoint(r.x + 5, r.y + 5) === e }), 'the button is in sight without scrolling'); await d.getByRole('button', { name: 'Create admin' }).click(); await p.getByText('Has not signed in').waitFor()
  const x = await browser!.newContext(), q = await x.newPage(); q.setDefaultTimeout(6000); q.on('pageerror', (e) => errors.push(e.message)); await q.goto(base); await signIn(q, 'modo', 'temporary-123')
  await q.getByLabel('Temporary password').fill('temporary-123'); await q.getByLabel('New password').fill('my own password 1'); await q.getByRole('button', { name: 'Save and continue' }).click(); await q.getByRole('navigation').getByRole('link', { name: 'Players' }).waitFor()
  for (const n of ['Console', 'Config', 'Admins', 'Backups', 'Discord']) assert.equal(await q.getByRole('navigation').getByRole('link', { name: n }).count(), 0, n)
  await q.goto(`${base}/console`); await q.getByText('You do not have permission to see this page.').waitFor()
  await p.reload(); await p.getByRole('button', { name: 'Delete modo' }).click(); await p.getByRole('dialog').getByRole('button', { name: 'Delete' }).click(); await q.getByRole('heading', { name: 'Sign in' }).waitFor(); await x.close()
})
test('player logs: everyone in Logs, sorted by script, filtered, searched, live; and the tab of one player', { skip }, async () => {
  const now = Date.now(), log = (i: number, category: string, message: string, resource: string, citizenId: string, id = 5) => ({ type: 'player_log', id, at: now, data: { resource: 'my_core', at: Math.floor(now / 1000) - i, category, message, metadata: { resource, citizenId, amount: 7000 + i, old: 1, new: 2 }, coords: { x: i < 4 ? 500 : 10, y: 20, z: 30 } } }), rows = p.locator('tbody tr'), first = async (t: string) => until(async () => (await rows.first().innerText()).includes(t))
  await fake.events({ type: 'join', id: 5, name: 'Trent', identifiers: [`license:${'cd'.repeat(20)}`], at: now }, { type: 'join', id: 4, name: 'Mallory', identifiers: [LIC], at: now })
  await fake.events(...Array.from({ length: 120 }, (_, i) => log(200 - i, 'money.add', `payment ${i}`, 'shop', 'ABC12345')), log(1, 'job.set', '<b>now a medic</b>', 'hospital', 'XYZ99999'), log(3, 'player.death', 'someone died', 'arena', 'MAL00001', 4))
  await p.goto(`${base}/logs`); await p.getByRole('tab', { name: 'Player Logs' }).click(); await first('<b>now a medic</b>'); assert.equal(await rows.count(), 100); await p.getByText('122 logs').waitFor()
  const by = p.getByRole('columnheader', { name: 'Script' }).getByRole('button'); await by.click(); await first('someone died'); await by.click(); await first('payment'); await p.getByRole('button', { name: 'Next' }).click(); await p.getByText('now a medic').waitFor(); assert.equal(await rows.count(), 22)
  await p.getByLabel('Script', { exact: true }).selectOption('hospital'); await until(async () => (await rows.count()) === 1); await p.getByRole('button', { name: '<b>now a medic</b>' }).click(); await p.getByText('7,001').or(p.getByText('7001')).waitFor(); await p.getByRole('button', { name: 'Clear filters' }).click(); await until(async () => (await rows.count()) === 100)
  await p.getByRole('button', { name: /^Character 1/ }).click(); await until(async () => (await rows.count()) === 1); await p.getByRole('button', { name: 'Clear filters' }).click(); await p.getByLabel(/^Search messages/).fill('amount 7003'); await first('someone died'); await until(async () => (await rows.count()) === 1); await p.getByRole('button', { name: 'Clear filters' }).click(); await until(async () => (await rows.count()) === 100)
  await p.goto(`${base}/logs?log=players`); await first('now a medic'); await p.getByRole('button', { name: '<b>now a medic</b>' }).click(); await p.getByText('500.0, 20.0, 30.0').first().waitFor(); await p.getByRole('button', { name: 'Everything within 100 m' }).click(); await until(async () => (await rows.count()) === 2); await p.getByRole('button', { name: /^Remove the filter Within 100 m/ }).click(); await until(async () => (await rows.count()) === 100)
  await p.goto(`${base}/logs?log=players`); await first('now a medic'); await fake.events(log(0, 'money.add', 'just now', 'shop', 'ABC12345')); await first('just now')
  await p.getByRole('switch', { name: 'Live' }).click(); await fake.events(log(0, 'money.add', 'while paused', 'shop', 'ABC12345')); await p.getByRole('button', { name: '1 new' }).click(); await first('while paused')
  await p.goto(`${base}/players?q=Trent`); await p.getByRole('link', { name: 'Trent' }).click(); await p.getByRole('tab', { name: 'Player Logs' }).click(); await p.getByText('123 logs').waitFor(); assert.equal(await p.getByText('someone died').count(), 0); await p.getByLabel('Character', { exact: true }).selectOption('XYZ99999'); await until(async () => (await rows.count()) === 1); assert.match(p.url(), /character=XYZ99999/)
  await p.getByLabel(/^Search messages/).fill('nothing like this'); await p.getByText('Nothing matches').waitFor()
})
test('every page opens without errors, on a desktop and on a phone', { skip }, async () => {
  for (const [width, height] of [[1440, 900], [390, 844]] as const) { await p.setViewportSize({ width, height })
    for (const u of ['', 'console', 'resources', 'config', 'schedules', 'players', 'players/1', 'bans', 'whitelist', 'logs', 'logs?log=audit', 'logs?log=players', 'discord', 'backups', 'admins', 'settings', 'diagnostics', 'setup']) { await p.goto(`${base}/${u}`); await p.getByRole('heading', { level: 1 }).waitFor(); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `/${u} is too wide at ${width}`) } }
  assert.deepEqual(errors, [])
})
