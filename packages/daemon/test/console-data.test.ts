// Watchtower by marksmanx
// What the dashboard shows and does: load of the PC, diagnostics, maintenance, many players at once, sorting.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { Db } from '../src/db.ts'
import { ResourceHealth } from '../src/health.ts'
import { Client, FakeResource, fakeServerDir, setup, until } from './helpers.ts'

let S: Awaited<ReturnType<typeof setup>>, game: FakeResource, dir = ''
const lic = (n: number) => `license:${n.toString(16).padStart(2, '0').repeat(20)}`, ids = new Map<string, number>()
before(async () => {
  S = await setup(); dir = fakeServerDir(S.dir); S.wt.settings.patch({ server: { exe: join(S.dir, 'game', '6m-serveur.exe'), dir } })
  game = new FakeResource(S.base, readFileSync(join(S.dir, 'data', 'bridge.token'), 'utf8').trim()); await game.start(['Ann', 'Bob', 'Cid', 'Dee'].map((name, i) => ({ id: i + 1, name, identifiers: [lic(i + 1)] })))
  for (const p of (await S.c.ok('GET', '/players')).rows) ids.set(p.name, p.id)
})
after(async () => { await game.stop(); await S.done() })
const status = async () => S.wt.hub.snapshot('server.status') as any

test('CPU and memory of the PC are measured while the server is off', async () => {
  await until(() => S.wt.server.telemetry.length > 0, 8000); const p = S.wt.server.telemetry[0]!; assert.equal(S.wt.server.state, 'stopped'); assert.equal(p.memory, null); assert.ok(p.hostCpu! >= 0 && p.hostCpu! <= 100); assert.ok(p.hostMemory! > 1 && p.hostMemory! < 100)
  const row = S.wt.db.get('SELECT * FROM telemetry')!; assert.equal(row.host_memory_percent, p.hostMemory)
  const s = await status(); assert.ok(s.host.memoryMb > 500 && s.host.threads > 0); assert.equal(s.connect, '127.0.0.1:39991')
})
test('diagnostics', async () => {
  const d = await S.c.ok('GET', '/diagnostics'); assert.ok(d.disk.free > 0 && d.disk.total > d.disk.free); assert.ok(d.database.size > 0); assert.equal(d.database.players, 4); assert.equal(d.versions.node, process.versions.node); assert.equal(d.ports[0].port, 39991); assert.equal(d.ports[0].ok, true); assert.match(d.ports.at(-1).text, /this PC only/)
})
test('maintenance goes back to the rule that was there before', async () => {
  await S.c.ok('PUT', '/whitelist/mode', { mode: 'approved' }); await S.c.ok('POST', '/server/maintenance', { on: true }); await S.c.ok('POST', '/server/maintenance', { on: true }); assert.equal((await status()).door, 'admin')
  assert.match((await game.call('/connect', { name: 'Eve', identifiers: [lic(9)] })).data.message, /maintenance/)
  assert.equal((await S.c.ok('POST', '/server/maintenance', { on: false })).mode, 'approved'); assert.equal((await S.c.ok('POST', '/whitelist/switch', { on: false })).mode, 'off'); assert.equal((await S.c.ok('POST', '/server/maintenance', { on: false })).mode, 'off')
  assert.ok((await game.call('/connect', { name: 'Eve', identifiers: [lic(9)] })).data.allow)
})
test('announcements have a style', async () => {
  await S.c.ok('POST', '/server/announce', { text: 'Storm', style: 'urgent' }); assert.equal(game.orders.at(-1).data.style, 'urgent'); await S.c.ok('POST', '/server/announce', { text: 'Hello' }); assert.equal(game.orders.at(-1).data.style, 'info'); await S.c.fails('POST', '/server/announce', { text: 'x', style: 'loud' })
})
test('one action on many players: each is checked and logged alone, failures come back with a name', async () => {
  const r = await S.c.ok('POST', '/players/bulk', { action: 'warn', ids: [ids.get('Ann'), ids.get('Bob'), ids.get('Bob'), 9999], text: 'Be nice' }); assert.equal(r.done, 2); assert.equal(r.failed.length, 1)
  await until(async () => (await status()).flagged === 2); const page = await S.c.ok('GET', '/players?sort=warns&dir=desc'); assert.deepEqual(page.rows.slice(0, 2).map((p: any) => p.name).sort(), ['Ann', 'Bob'])
  assert.deepEqual((await S.c.ok('GET', '/players?filter=online,warned&sort=name&dir=desc')).rows.map((p: any) => p.name), ['Bob', 'Ann'])
  const b = await S.c.ok('POST', '/players/bulk', { action: 'ban', ids: [ids.get('Cid'), ids.get('Dee')], text: 'Together', durationSeconds: 3600 }); assert.equal(b.done, 2); assert.equal((await status()).bans, 2)
  const list = await S.c.ok('GET', '/bans?sort=player&dir=asc&length=temporary&status=active'); assert.deepEqual(list.rows.map((x: any) => x.player_name), ['Cid', 'Dee']); assert.equal(list.authors[0].name, 'owner'); assert.equal((await S.c.ok('GET', '/bans?length=permanent')).total, 0); assert.equal((await S.c.ok('GET', `/bans?author=${list.authors[0].id}`)).total, 2)
  const again = await S.c.ok('POST', '/players/bulk', { action: 'ban', ids: [ids.get('Cid')], text: 'Twice', durationSeconds: 3600 }); assert.match(again.failed[0].error, /Already banned/); assert.equal(again.failed[0].name, 'Cid')
  assert.equal((await S.c.ok('POST', '/bans/revoke', { ids: list.rows.map((x: any) => x.id), reason: 'Over' })).done, 2); assert.equal((await status()).bans, 0)
})
test('kick everyone leaves the person who asks', async () => {
  S.wt.db.run('UPDATE admins SET license=? WHERE is_master=1', lic(1)); game.orders.length = 0
  const r = await S.c.ok('POST', '/players/kick-all', { reason: 'Update' }); assert.equal(r.stayed, 1); assert.ok(r.done >= 3); assert.ok(!game.orders.some((o) => o.type === 'kick' && o.data.serverId === 1)); assert.ok((await S.c.ok('GET', '/audit')).some((a: any) => a.action === 'player.kick_all'))
})
test('someone with few rights cannot use the new doors', async () => {
  await S.c.ok('POST', '/admins', { username: 'modo', password: 'temporary-123', permissions: ['players.view', 'warns.create'] }); const m = await new Client(S.base).login('modo', 'temporary-123'); await m.ok('POST', '/password', { current: 'temporary-123', next: 'my own password 1' })
  for (const [u, b] of [['/players/kick-all', { reason: 'x' }], ['/server/maintenance', { on: true }], ['/bans/revoke', { ids: [1], reason: 'x' }], ['/whitelist/switch', { on: true }], ['/players/bulk', { action: 'ban', ids: [1], text: 'x', durationSeconds: 60 }], ['/players/bulk', { action: 'whitelist', ids: [1] }]] as const) assert.equal((await m.fails('POST', u, b)).status, 403, u)
  assert.equal((await m.fails('GET', '/diagnostics')).status, 403); assert.equal((await m.ok('POST', '/players/bulk', { action: 'warn', ids: [ids.get('Bob')], text: 'Careful' })).done, 1)
})
test('logs take several types and levels, and a start time', async () => {
  const j = await S.c.ok('GET', '/journal?category=moderation,server&severity=warn,danger'); assert.ok(j.length > 0 && j.every((r: any) => ['moderation', 'server'].includes(r.category) && r.severity !== 'info')); assert.equal((await S.c.ok('GET', `/audit?from=${Date.now() + 1000}`)).length, 0); assert.ok((await S.c.ok('GET', '/audit?origin=web&outcome=ok')).length > 0)
})
test('errors of a resource are counted until it is stopped', () => {
  const h = new ResourceHealth(), say = (text: string, level: 'info' | 'error' = 'info', source = '6M') => h.hear({ seq: 1, at: 0, level, source, text })
  say("^1SCRIPT ERROR: @garage/main.lua:3: attempt to index a nil value (local 't')", 'error', 'garage'); say('stack traceback:', 'error', 'garage'); say('\t@garage/main.lua:3: in function <x>^7', 'error', 'garage'); say('Started resource garage')
  assert.equal(h.of('garage').errors, 1); assert.match(h.of('garage').last!, /^SCRIPT ERROR: @garage/); say('Stopping resource garage'); assert.equal(h.of('garage').errors, 0); assert.equal(h.of('chat').last, null)
})
test('a database made before this version is upgraded and keeps its rows', async () => {
  const f = join(S.dir, 'old.sqlite'), { DatabaseSync } = await import('node:sqlite'), { createHash } = await import('node:crypto'), sql = readFileSync(join(import.meta.dirname, '..', 'migrations', '001_init.sql'), 'utf8').replaceAll('\r\n', '\n'), old = new DatabaseSync(f)
  old.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, sha256 TEXT NOT NULL, applied_at INTEGER NOT NULL)'); old.exec(sql); old.prepare('INSERT INTO schema_migrations VALUES (?,?,?)').run('001_init.sql', createHash('sha256').update(sql).digest('hex'), 1); old.exec('INSERT INTO telemetry VALUES (5,1,2,3,4)'); old.close()
  const db = new Db(f), r = db.get('SELECT * FROM telemetry')!; assert.equal(r.players, 4); assert.equal(r.host_cpu_percent, null); db.close()
})
