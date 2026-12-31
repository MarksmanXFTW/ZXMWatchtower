// Watchtower by marksmanx
// The whole path of a new owner, with nothing replaced: Edge, the panel, the daemon, and a real ZexM server with the real resource.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { createApp } from '../../daemon/src/app.ts'
import { builtinRecipes, deploy, findPackage } from '../../daemon/src/recipes.ts'
import { PASSWORD, temp, until } from '../../daemon/test/helpers.ts'

const pkg = process.platform === 'win32' && existsSync(join(import.meta.dirname, '..', 'dist', 'index.html')) ? findPackage([]) : null
test('from the PIN to a ban that ZexM itself knows', { skip: pkg ? false : 'needs Windows, a ZexM server package and a built panel', timeout: 100_000 }, async () => {
  const t = temp(), wt = await createApp({ dataDir: join(t.dir, 'data'), host: '127.0.0.1', port: 0 }), base = await wt.listen(), errors: string[] = []
  const f = await deploy(builtinRecipes().find((r) => r.id === 'vanilla')!, join(t.dir, 'server'), { name: 'End to end' }, [dirname(pkg!)], () => {}), sc = join(f.dir, 'server.cfg'); writeFileSync(sc, readFileSync(sc, 'utf8').replaceAll(':30120', ':30197'))
  const browser = await chromium.launch({ channel: 'msedge' }), p = await browser.newPage(); p.setDefaultTimeout(12_000); p.on('pageerror', (e) => errors.push(e.message)); const button = (name: string) => p.getByRole('button', { name, exact: true })
  try {
    await p.goto(base); await p.getByLabel('PIN').fill(wt.auth.newPin()); await p.getByLabel('Username').fill('owner'); await p.getByLabel('Password').fill(PASSWORD); await button('Create the master account').click()
    await p.getByLabel('Server folder').fill(f.dir); await button('Use').click(); await p.getByRole('heading', { name: 'Connect the game' }).waitFor(); await button('Apply').click(); await p.getByText('Done.').waitFor(); await button('Open the panel').click()
    assert.ok(!(await p.content()).includes(wt.bridgeToken)); await button('Start').first().click(); await until(() => wt.bridge.up, 25_000)
    await p.goto(`${base}/console`); await p.getByText(/watchtower/i).first().waitFor(); await p.getByLabel('Console command').fill('resources'); await p.keyboard.press('Enter'); await until(() => wt.server.lines.some((l) => /started\s+watchtower/.test(l.text)), 8000)
    await p.goto(`${base}/resources`); await p.getByRole('row', { name: /watchtower/ }).first().waitFor()
    await p.goto(`${base}/bans`); await button('New ban').click(); const d = p.getByRole('dialog'); await d.getByLabel(/identifier/i).first().fill(`license:${'c'.repeat(40)}`); await d.getByLabel('Reason', { exact: true }).fill('End to end'); await d.getByRole('button', { name: /^Ban/ }).last().click()
    const engine = () => (wt.db.get('SELECT engine_ban_id e, revoked_at r FROM bans') as any) ?? {}; await until(() => engine().e > 0, 10_000)
    await button('Lift ban').click(); await p.getByRole('dialog').getByLabel('Reason').fill('Over'); await p.getByRole('dialog').getByRole('button', { name: 'Lift ban' }).click(); await until(() => engine().r && engine().e === null, 10_000)
    await p.goto(base); await button('Stop').first().click(); const c = p.getByRole('dialog').getByRole('button', { name: /stop/i }); await until(async () => { if (await c.isVisible()) await c.click(); return wt.server.state !== 'running' }, 8000); await until(() => wt.server.state === 'stopped', 20_000)
    assert.ok(wt.logs.searchAudit({}).some((a: any) => a.action === 'ban.revoke')); assert.deepEqual(errors, [])
  } finally { await browser.close(); if (wt.server.pid) await wt.server.stop(); await wt.close(); t.clean() }
})
