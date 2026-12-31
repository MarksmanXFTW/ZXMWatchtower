// Watchtower by marksmanx
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { strToU8, zipSync } from 'fflate'
import { sha256 } from '../src/crypto.ts'
import { Db } from '../src/db.ts'
import { Updates, newer, repoOf } from '../src/updates.ts'
import { setup, temp, until } from './helpers.ts'

const GOOD = { 'package.json': '{"version":"0.2.0"}', 'start.cmd': 'x', 'packages/daemon/src/main.ts': 'x', 'packages/web/dist/index.html': 'x', 'resource/watchtower/fxmanifest.lua': 'x' }
const zip = (f: Record<string, string>) => Buffer.from(zipSync(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, strToU8(v)]))))
const make = (t: any, z: Buffer, over: { digest?: string; url?: string; tag?: string; status?: number; launched?: boolean; prepare?: () => Promise<void> } = {}) => {
  const d = temp(); t.after(() => d.clean()); const asked: string[] = []
  const u = new Updates({ root: d.dir, db: new Db(':memory:'), version: '0.1.0', repo: 'me/tower', launched: over.launched ?? true, enabled: () => true, prepare: over.prepare ?? (async () => {}),
    fetch: (async (url: string) => { asked.push(url); return url.includes('api.github.com') ? new Response(JSON.stringify({ tag_name: over.tag ?? 'v0.2.0', body: 'News', assets: [{ name: 'watchtower.zip', digest: over.digest ?? `sha256:${sha256(z)}`, browser_download_url: over.url ?? 'https://github.com/me/tower/releases/download/v0.2.0/watchtower.zip' }] }), { status: over.status ?? 200 }) : new Response(new Uint8Array(z)) }) as any })
  return { u, dir: d.dir, asked }
}
test('versions and addresses', () => {
  assert.ok(newer('0.10.0', '0.9.9')); assert.ok(!newer('0.1.0', '0.1.0')); assert.ok(!newer('0.1.0', '0.2.0')); assert.ok(!newer('1.0.0-beta', '0.1.0'))
  assert.equal(repoOf('https://github.com/me/tower'), 'me/tower'); assert.equal(repoOf({ url: 'git+https://github.com/me/tower.git' }), 'me/tower'); assert.equal(repoOf(''), ''); assert.equal(repoOf(undefined), '')
})
test('a new release is found, checked, unpacked, and handed to start.cmd', async (t) => {
  const { u, dir } = make(t, zip(GOOD)); let ready = 0; u.onReady = () => ready++; const s = await u.check(); assert.equal(s.latest, '0.2.0'); assert.ok(s.available); assert.equal(s.blocked, null); assert.equal(s.notes, 'News')
  await u.install(); assert.equal(u.status.step, 'restart'); assert.deepEqual(JSON.parse(readFileSync(join(dir, '.update', 'ready.json'), 'utf8')), { from: '0.1.0', to: '0.2.0' }); assert.ok(existsSync(join(dir, '.update', 'new', 'start.cmd'))); assert.throws(() => u.install(), /already running/)
  await new Promise((r) => { setTimeout(r, 1700) }); assert.equal(ready, 1)
})
test('bad files change nothing', async (t) => {
  const cases: [string, Buffer, any, RegExp][] = [['another file', zip(GOOD), { digest: `sha256:${'0'.repeat(64)}` }, /not the one/], ['a path outside', zip({ ...GOOD, '../evil.txt': 'x' }), {}, /not allowed/], ['the data folder', zip({ ...GOOD, 'data/secret.key': 'x' }), {}, /not allowed/],
    ['another version', zip({ ...GOOD, 'package.json': '{"version":"0.3.0"}' }), {}, /another version/], ['missing files', zip({ 'package.json': '{"version":"0.2.0"}' }), {}, /not complete/], ['cannot start', zip(GOOD), { prepare: async () => { throw new Error('It does not start.') } }, /does not start/]]
  const log = console.error; console.error = () => {}; t.after(() => { console.error = log })
  for (const [name, z, over, why] of cases) { const { u, dir } = make(t, z, over); await u.check(); await u.install(); assert.equal(u.status.step, 'failed', name); assert.match(u.status.error!, why, name); assert.ok(!existsSync(join(dir, '.update')), name); assert.ok(!existsSync(join(dir, '..', 'evil.txt')), name) }
})
test('what cannot be checked or installed says why', async (t) => {
  for (const o of [{ url: 'https://example.com/watchtower.zip' }, { url: 'https://github.com/other/tower/releases/download/v0.2.0/watchtower.zip' }, { digest: 'md5:1' }]) { const { u } = make(t, zip(GOOD), o); assert.match((await u.check()).blocked!, /no file/); assert.throws(() => u.install(), /no file/) }
  const a = make(t, zip(GOOD), { launched: false }); assert.match((await a.u.check()).blocked!, /start\.cmd/)
  const b = make(t, zip(GOOD), { tag: 'v0.1.0' }); assert.equal((await b.u.check()).available, false); assert.throws(() => b.u.install(), /no newer/)
  const c = make(t, zip(GOOD), { status: 404 }); assert.equal((await c.u.check()).error, null); const e = make(t, zip(GOOD), { status: 403 }); assert.match((await e.u.check()).error!, /wait/)
})
test('only the master admin sees and installs updates', async (t) => {
  const s = await setup(); t.after(() => s.done()); const all = await s.c.ok('GET', '/updates'); assert.equal(all.available, false)
  await s.c.ok('POST', '/admins', { username: 'helper', password: 'another long password', permissions: ['settings.manage', 'admins.manage'].filter((p) => p !== '') }); const { Client } = await import('./helpers.ts')
  const h = await new Client(s.base).login('helper', 'another long password'); assert.equal((await h.fails('GET', '/updates')).status, 403); assert.equal((await h.fails('POST', '/updates/install')).status, 403)
  assert.equal((await s.c.ok('PATCH', '/settings', { updates: { check: false } })).updates.check, false); await until(() => true)
})
