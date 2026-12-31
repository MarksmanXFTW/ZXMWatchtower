// Watchtower by marksmanx
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { menu, open } from './game.ts'

const T = { timeout: 45_000 }
test('keyboard only: find a player, ban with a ready-made reason', T, async (t) => {
  const g = await open(); t.after(g.close); assert.ok(g.calls.some((c) => c.name === 'ready')); assert.equal(await g.page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor), 'rgba(0, 0, 0, 0)', 'the game stays visible')
  await g.send('menu', menu); const key = (k: string) => g.page.keyboard.press(k); await g.page.getByRole('heading', { name: 'Vice Nights RP' }).waitFor()
  await key('Enter'); await g.page.keyboard.type('vice'); await g.page.getByText('Vice Baron').waitFor(); assert.equal(await g.page.locator('[data-i]').count(), 1); await key('Enter'); await g.page.getByRole('heading', { name: 'Vice Baron' }).waitFor()
  assert.ok(await g.page.getByText('Revive').isVisible(), 'a dead player is revived')
  while (!(await g.page.locator('[data-at]').innerText()).startsWith('Ban')) await key('ArrowDown'); await key('Enter')
  await g.page.getByLabel('Reason', { exact: true }).waitFor(); await key('Control+Enter'); await g.page.getByText('Write something first.').waitFor(); assert.equal(g.actions().length, 0)
  await g.page.getByRole('button', { name: 'Ramming' }).click(); await g.page.getByLabel('How long').fill('soon'); await key('Control+Enter'); await g.page.getByText(/Write 30m/).waitFor(); await g.page.getByLabel('How long').fill('2d')
  g.answers.action = () => ({ ok: true, extra: { ban: 'WT-BAN-7K2P9' }, self: menu.self }); await key('Control+Enter'); await g.page.getByText('WT-BAN-7K2P9').waitFor()
  assert.deepEqual(g.actions(), [{ action: 'player.ban', target: 4, data: { reason: 'Ramming other players on purpose', durationSeconds: 172800 } }]); await g.page.getByRole('heading', { name: 'Vice Baron' }).waitFor()
  await key('Backspace'); await key('Backspace'); await key('Backspace'); await key('Backspace'); await key('Backspace'); await key('Backspace'); await g.page.getByRole('heading', { name: 'Vice Nights RP' }).waitFor(); await key('F9'); await g.page.getByRole('heading').waitFor({ state: 'detached' }); assert.ok(g.calls.some((c) => c.name === 'close')); assert.deepEqual(g.errors, [])
})
test('mouse, switches, errors, and tools that ZexM does not have', T, async (t) => {
  const g = await open(); t.after(g.close); await g.send('menu', menu); await g.page.getByRole('button', { name: 'Yourself' }).click()
  assert.equal(await g.page.getByRole('button', { name: 'God mode' }).getAttribute('aria-pressed'), 'true')
  g.answers.action = () => ({ ok: false, error: 'Get out of the vehicle first.', self: menu.self }); await g.page.getByRole('button', { name: /^NoClip/ }).click(); await g.page.getByText('Get out of the vehicle first.').waitFor(); assert.deepEqual(g.actions()[0], { action: 'self.noclip', data: { on: true } })
  assert.ok(await g.page.getByText('Awaiting ZexM Native').first().isVisible()); await g.page.getByRole('button', { name: 'Super jump' }).click({ force: true }); await g.page.getByText('ZexM has no super jump function.').waitFor(); assert.equal(g.actions().length, 1, 'nothing was sent')
  await g.send('people', { players: menu.players, self: { ...menu.self, noclip: true } }); await g.page.locator('[aria-pressed=true]', { hasText: 'NoClip' }).waitFor()
  await g.page.keyboard.press('Backspace'); await g.page.getByRole('button', { name: 'Vehicles' }).click(); await g.page.getByRole('button', { name: 'Spawn by name' }).click(); await g.page.keyboard.type('futo'); await g.page.getByRole('button', { name: /Futo/ }).first().click(); assert.equal(g.actions().at(-1).data.model, 'futo'); assert.deepEqual(g.errors, [])
})
test('an announcement has a style, and each style looks different', T, async (t) => {
  const g = await open(); t.after(g.close); await g.send('menu', menu); await g.page.getByRole('button', { name: 'Everyone' }).click(); await g.page.getByRole('button', { name: 'Announcement' }).click(); g.answers.action = () => ({ ok: true, self: menu.self })
  await g.page.getByLabel('To everyone on the server').fill('Restart now'); await g.page.keyboard.press('Tab'); await g.page.keyboard.press('ArrowRight'); await g.page.keyboard.press('ArrowRight'); await g.page.keyboard.press('Control+Enter'); await g.page.getByText('Announced.').waitFor()
  assert.deepEqual(g.actions(), [{ action: 'all.announce', data: { text: 'Restart now', style: 'urgent' } }])
  await g.send('close'); await g.send('announce', { text: 'Old server, no style', author: 'rosa' }); await g.page.getByText('Announcement').waitFor(); await g.send('announce', { text: 'Now', author: 'rosa', style: 'urgent' }); await g.page.getByText('Urgent').waitFor(); assert.deepEqual(g.errors, [])
})
test('an admin with few permissions sees only those tools', T, async (t) => {
  const g = await open(); t.after(g.close); await g.send('menu', { ...menu, master: false, permissions: ['players.view', 'players.kick'], templates: {}, favorites: {} }); await g.page.getByRole('button', { name: 'Players' }).waitFor()
  assert.equal(await g.page.getByRole('button', { name: 'World' }).count(), 0); await g.page.getByRole('button', { name: 'Players' }).click(); await g.page.getByRole('button', { name: /Rosa/ }).waitFor(); await g.page.getByRole('button', { name: /Night Heron/ }).click(); await g.page.getByRole('button', { name: 'Kick' }).waitFor(); assert.equal(await g.page.locator('[data-i]').count(), 1)
  await g.send('people', { players: menu.players.slice(0, 1), self: menu.self }); await g.page.getByText('has left the server').waitFor()
})
test('a warning needs a real hold, and letting go starts again', T, async (t) => {
  const g = await open(); t.after(g.close); await g.send('warn', { id: 9, publicId: 'WT-WARN-1', reason: 'Ramming', author: 'rosa', seconds: 2, more: 0 }); await g.page.getByRole('alertdialog').waitFor(); await g.send('menu', menu); assert.equal(await g.page.getByRole('heading', { name: 'Vice Nights RP' }).count(), 0)
  await g.page.keyboard.down('Space'); await g.page.waitForTimeout(1200); await g.page.keyboard.up('Space'); await g.page.getByText('Hold Space to accept').first().waitFor(); await g.page.waitForTimeout(1300); assert.ok(!g.calls.some((c) => c.name === 'warned'))
  await g.page.keyboard.down('Space'); await g.page.getByRole('alertdialog').waitFor({ state: 'detached' }); assert.deepEqual(g.calls.filter((c) => c.name === 'warned').map((c) => c.data), [{ id: 9 }]); assert.deepEqual(g.errors, [])
})
