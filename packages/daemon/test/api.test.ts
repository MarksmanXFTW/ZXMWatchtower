// Watchtower by marksmanx
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { WebSocket } from 'ws'
import { ALL_PERMISSIONS } from '@watchtower/protocol'
import { Client, FakeResource, PASSWORD, SERVER_CFG, fakeServerDir, setup, until } from './helpers.ts'

let S: Awaited<ReturnType<typeof setup>>, game: FakeResource
const hooks: any[] = [], discord = createServer((q, r) => { let b = ''; q.on('data', (d) => (b += d)).on('end', () => { hooks.push({ url: q.url, body: JSON.parse(b) }); r.statusCode = 204; r.end() }) })
const P = (id: number, l = `p${id}`, name = `Player${id}`) => ({ id, name, identifiers: [`license:${l}`, `license2:${l}`, 'net:home'] })
before(async () => { await new Promise<void>((r) => discord.listen(0, '127.0.0.1', r)); S = await setup({ webhookRule: /^http:\/\/127\.0\.0\.1:\d+\// }); S.wt.settings.patch({ server: { dir: fakeServerDir(S.dir), managed: false } }); game = new FakeResource(S.base, S.wt.bridgeToken) })
after(async () => { await game.stop(); await S.done(); discord.closeAllConnections(); discord.close() })

test('first run cannot be claimed twice; sign-in is guarded', async () => {
  const c = new Client(S.base); assert.equal((await c.fails('POST', '/claim', { pin: '0', username: 'evil', password: PASSWORD })).status, 409)
  assert.equal((await c.fails('GET', '/session')).status, 401)
  assert.equal((await S.c.raw('POST', '/api/logout', undefined, { 'x-csrf-token': 'wrong' })).data.error.code, 'csrf')
  assert.equal((await S.c.raw('POST', '/api/login', { username: 'a', password: 'b' }, { origin: 'http://evil.example' })).status, 403)
  const rebind = await new Promise<number>((r) => import('node:http').then(({ get }) => get(`${S.base}/api/state`, { headers: { host: 'evil.example' } }, (x) => { x.resume(); r(x.statusCode!) }))); assert.equal(rebind, 403)
  const codes = await Promise.all(Array.from({ length: 8 }, () => c.raw('POST', '/api/login', { username: 'nobody', password: 'x' }).then((r) => r.status))); assert.ok(codes.includes(429), `parallel guesses are slowed: ${codes}`)
})
test('permissions: no escalation', async () => {
  const mk = async (u: string, permissions: string[]) => { await S.c.ok('POST', '/admins', { username: u, password: 'temporary-pass', permissions }); const c = await new Client(S.base).login(u, 'temporary-pass'); assert.equal((await c.fails('GET', '/players')).code, 'must_change_password'); await c.ok('POST', '/password', { current: 'temporary-pass', next: `${u}-new-password` }); return c }
  const boss = await mk('manager', ['admins.manage', 'players.view', 'bans.create']), mod = await mk('helper', ['players.view'])
  assert.equal((await boss.fails('POST', '/admins', { username: 'puppet', password: PASSWORD, permissions: ['console.write'] })).status, 403)
  const list = await S.c.ok('GET', '/admins'), id = (n: string) => list.find((a: any) => a.username === n).id
  assert.equal((await boss.fails('PATCH', `/admins/${id('manager')}`, { permissions: ALL_PERMISSIONS })).status, 403); assert.equal((await boss.fails('PATCH', `/admins/${id('owner')}`, { password: PASSWORD })).status, 403)
  await S.c.ok('POST', '/admins', { username: 'strong', password: PASSWORD, permissions: ['console.write'] }); const strong = (await S.c.ok('GET', '/admins')).find((a: any) => a.username === 'strong').id
  assert.equal((await boss.fails('PATCH', `/admins/${strong}`, { password: 'taking-it-over' })).status, 403, 'cannot reset the password of someone with more rights')
  for (const [m, p, b] of [['POST', '/bans', { reason: 'x', durationSeconds: 60 }], ['GET', '/config'], ['GET', '/journal'], ['POST', '/server/start'], ['GET', '/setup'], ['GET', '/admins'], ['POST', '/setup/install', {}]] as const) assert.equal((await mod.fails(m, p, b)).status, 403, `${m} ${p}`)
  await S.c.ok('PATCH', `/admins/${id('helper')}`, { disabled: true }); assert.equal((await mod.fails('GET', '/players')).status, 401)
  await game.start([P(1)]); const pid = (await boss.ok('GET', '/players')).rows[0].id
  assert.equal((await boss.fails('POST', '/bans', { playerId: pid, reason: 'x', durationSeconds: null })).status, 403, 'permanent needs its own right')
})
test('bridge refuses a wrong token and web pages', async () => {
  assert.equal((await game.call('/hello', {}, 'nope')).status, 401)
  const r = await fetch(`${S.base}/bridge/v1/hello`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${S.wt.bridgeToken}`, origin: 'http://x' }, body: '{}' }); assert.equal(r.status, 403)
})
test('join, warn, acknowledge, message, freeze, kick', async () => {
  await game.events({ type: 'join', ...P(2) }); const row = (await S.c.ok('GET', '/players?text=Player2')).rows[0]; assert.equal(row.serverId, 2)
  await S.c.ok('POST', `/players/${row.id}/warn`, { reason: 'Drive carefully' }); const o = await until(() => game.orders.find((x) => x.type === 'warn')); assert.equal(o.data.serverId, 2)
  await until(async () => (await S.c.ok('GET', `/players/${row.id}`)).warns[0].delivered_at); await game.events({ type: 'warn_ack', id: 2, data: { warnId: o.data.warnId } }); assert.ok((await S.c.ok('GET', `/players/${row.id}`)).warns[0].acknowledged_at)
  await S.c.ok('POST', `/players/${row.id}/message`, { text: 'hi' }); await S.c.ok('POST', `/players/${row.id}/freeze`, { on: true })
  game.answer = (x) => ({ id: x.id, ok: false, error: 'ZexM said no.' }); assert.match((await S.c.fails('POST', `/players/${row.id}/heal`)).message, /ZexM said no/); game.answer = (x) => ({ id: x.id, ok: true })
  await S.c.ok('POST', `/players/${row.id}/kick`, { reason: 'bye' }); assert.match(game.orders.at(-1).data.reason, /kicked from Test City\nReason: bye/)
  await game.events({ type: 'leave', id: 2, data: { reason: 'Kicked' } }); assert.equal((await S.c.fails('POST', `/players/${row.id}/message`, { text: 'x' })).message, 'This player is offline.')
})
test('ban: kicks now, refuses at the door, lifts', async () => {
  await game.events({ type: 'join', ...P(3) }); const id = (await S.c.ok('GET', '/players?text=Player3')).rows[0].id; game.orders.length = 0
  const b = await S.c.ok('POST', '/bans', { playerId: id, reason: 'Vehicle ramming', durationSeconds: 86400, evidence: [{ url: 'https://clip.example/1' }] }); assert.match(b.public_id, /^WT-BAN-\d{4}$/); await until(() => game.orders.some((o) => o.type === 'kick') && game.orders.some((o) => o.type === 'ban.add'))
  const no = (await game.call('/connect', P(9, 'p3', 'New Name'))).data; assert.equal(no.allow, false); assert.ok(no.message.includes(b.public_id) && no.message.includes('Vehicle ramming') && no.message.includes('Time left'))
  assert.equal((await game.call('/connect', P(9, 'fresh'))).data.allow, true, 'someone on the same connection gets in'); assert.equal((await game.start([], 'b1')).bans.length, 1)
  await S.c.ok('POST', `/bans/${b.id}/revoke`, { reason: 'Appeal accepted' }); assert.equal((await game.call('/connect', P(9, 'p3'))).data.allow, true); assert.equal((await S.c.ok('GET', '/bans?status=revoked')).rows[0].revoke_reason, 'Appeal accepted')
})
test('whitelist: queue and modes', async () => {
  await S.c.ok('PUT', '/whitelist/mode', { mode: 'approved' }); const r = (await game.call('/connect', P(9, 'stranger', 'Stranger'))).data; assert.equal(r.allow, false); const code = /code: (\w{6})/.exec(r.message)![1]
  const q = (await S.c.ok('GET', '/whitelist')).requests.find((x: any) => x.code === code); await S.c.ok('POST', `/whitelist/requests/${q.id}`, { approve: true }); assert.equal((await game.call('/connect', P(9, 'stranger'))).data.allow, true)
  await S.c.ok('PUT', '/whitelist/mode', { mode: 'admin' }); assert.equal((await game.call('/connect', P(9, 'stranger'))).data.allow, false); await S.c.ok('PATCH', '/admins/1', { license: 'license:bossman' }); assert.equal((await game.call('/connect', P(9, 'bossman'))).data.allow, true); await S.c.ok('PUT', '/whitelist/mode', { mode: 'off' })
})
test('in-game menu: identity comes from the server, rights from Watchtower', async () => {
  await game.events({ type: 'join', ...P(5, 'bossman', 'Owner') }, { type: 'join', ...P(6) })
  assert.equal((await game.call('/menu', { source: 6 })).data.allowed, false); assert.equal((await game.call('/menu', { source: 5 })).data.allowed, true)
  assert.equal((await game.call('/action', { source: 6, action: 'self.noclip', license: 'license:bossman' })).data.ok, false); assert.equal((await game.call('/action', { source: 5, action: 'self.noclip' })).data.ok, true)
  assert.equal((await game.call('/action', { source: 5, action: 'constructor' })).data.ok, false); assert.equal((await game.call('/action', { source: 5, action: 'player.freeze', target: 99 })).data.error, 'This player has left.')
  const b = (await game.call('/action', { source: 5, action: 'player.ban', target: 6, data: { reason: 'fire', durationSeconds: 3600 } })).data; assert.match(b.ban, /WT-BAN/); assert.equal((await game.call('/action', { source: 5, action: 'player.ban', target: 5, data: { reason: 'me', permanent: true } })).data.ok, false)
  assert.equal((await game.call('/action', { source: 5, action: 'favorite.add', data: { label: 'Pier', x: 1, y: 2, z: 3 } })).data.favorites.length, 1)
})
test('journal: one line per death, chat, same connection flag, anti-cheat counter', async () => {
  await game.events({ type: 'join', ...P(7) }, { type: 'death', id: 7, data: { killer: 5, weapon: 'pistol', distance: 12.4 } }, { type: 'death', id: 7, data: { cause: 'bullet' } }, { type: 'chat', id: 7, data: { text: 'hello <b>@everyone</b>' } }, { type: 'nonsense' }, null)
  const d = await S.c.ok('GET', '/journal?category=death'); assert.equal(d.length, 1); assert.equal(d[0].message, 'Owner killed Player7 with pistol from 12 m')
  assert.ok((await S.c.ok('GET', '/journal?category=anticheat')).some((x: any) => /shares an Internet connection/.test(x.message)))
  await game.call('/events', { events: [], state: { delay: 3, players: [{ id: 7, x: 1, refusals: 2 }] } }); assert.ok((await S.c.ok('GET', '/journal?category=anticheat')).some((x: any) => /refused 2 movements/.test(x.message)))
})
test('player logs: stored, filtered, paged, private, forgotten with the journal', async () => {
  const log = (id: number, data: any, at = Date.now()) => ({ type: 'player_log', id, at, data }), L = async (q = '') => (await S.c.ok('GET', `/player-logs?${q}`)).rows, msgs = async (q?: string) => (await L(q)).map((r: any) => r.message)
  await game.events({ type: 'join', ...P(8, 'logged', 'Logged') }, { type: 'join', ...P(9, 'other', 'Other') }); const id = (await S.c.ok('GET', '/players?text=Logged')).rows[0].id
  const now = Date.now(), T = Math.floor(now / 1000), base = { resource: 'my_core', player: 'Logged', license: 'license:logged' }
  await game.events(log(8, { ...base, at: T - 100, category: 'money.add', message: 'Ann received 50 cash', metadata: { resource: 'shop', citizenId: 'ABC12345', license: 'logged', amount: 50 } }), log(8, { ...base, at: T - 50, category: 'money.remove', message: 'Ann paid 20 bank', metadata: { resource: 'garage', citizenId: 'ABC12345' } }),
    log(8, { ...base, at: T - 10, category: 'job.set', message: 'Bea is now a medic', metadata: { citizenId: 'XYZ99999' } }), log(0, { resource: 'my_core', category: 'player.delete', message: 'Bea was deleted', metadata: { license: 'logged' } }), log(9, { resource: 'moneybag', category: 'moneybag', message: 'from the connection' }))
  const all = await L(`player=${id}`); assert.deepEqual(all.map((r: any) => r.category), ['player.delete', 'job.set', 'money.remove', 'money.add']); assert.equal(all[3].at, (T - 100) * 1000); assert.equal(all[3].metadata.amount, 50); assert.equal(all[3].license, 'logged'); assert.equal(all[3].player_name, 'Logged')
  const [bag] = await L('resource=moneybag'); assert.equal(bag.license, 'other', 'found from the person who is online'); assert.equal(bag.player_name, 'Other'); assert.equal(bag.metadata, null)
  assert.equal((await L('category=money.')).length, 2); assert.equal((await L('category=money.,job.')).length, 3); assert.deepEqual(await msgs('citizenId=XYZ99999'), ['Bea is now a medic']); assert.deepEqual(await msgs('resource=shop'), ['Ann received 50 cash']); assert.equal((await L(`resource=my_core&player=${id}`)).length, 4)
  assert.deepEqual(await msgs('text=rece%20cash'), ['Ann received 50 cash']); assert.deepEqual(await msgs(`player=${id}&from=${(T - 60) * 1000}&to=${(T - 5) * 1000}`), ['Bea is now a medic', 'Ann paid 20 bank']); assert.equal((await L('category=%25')).length, 0); assert.equal((await L('text=%22%20OR%20*')).length, 0); assert.equal((await L('player=99999')).length, 0)
  const one = await L(`player=${id}&limit=3`), two = await L(`player=${id}&limit=3&page=2`); assert.equal(one.length, 3); assert.deepEqual([...one, ...two], all)
  for (const q of ['player=abc', 'limit=0', 'limit=-1', 'limit=1.5', 'limit=9999999', 'page=0', 'page=x', 'sort=metadata', 'sort=id;drop', 'dir=up', 'from=-5', `text=${'x'.repeat(300)}`, 'player=1&player=2']) assert.equal((await S.c.fails('GET', `/player-logs?${q}`)).status, 400, q)
  const page = await S.c.ok('GET', `/player-logs?player=${id}&limit=3&page=2`); assert.deepEqual([page.total, page.page, page.pageSize], [4, 2, 3]); assert.equal(all[0].player_id, id)
  const by = async (sort: string, dir: string, col: string) => (await L(`player=${id}&sort=${sort}&dir=${dir}`)).map((r: any) => r[col])
  assert.deepEqual(await by('script', 'asc', 'script'), ['garage', 'my_core', 'my_core', 'shop']); assert.deepEqual(await by('script', 'desc', 'script'), ['shop', 'my_core', 'my_core', 'garage']); assert.deepEqual(await by('script', 'asc', 'category'), ['money.remove', 'player.delete', 'job.set', 'money.add'], 'newest first inside a script')
  assert.deepEqual(await by('character', 'asc', 'citizen_id'), ['ABC12345', 'ABC12345', 'XYZ99999', null]); assert.deepEqual(await by('character', 'desc', 'citizen_id'), ['XYZ99999', 'ABC12345', 'ABC12345', null], 'empty ones last both ways'); assert.deepEqual(await by('time', 'asc', 'category'), ['money.add', 'money.remove', 'job.set', 'player.delete'])
  assert.deepEqual(await msgs(`player=${id}&text=amount%2050`), ['Ann received 50 cash'], 'finds the details'); assert.deepEqual(await msgs('text=xyz999'), ['Bea is now a medic'], 'finds a character'); assert.equal((await L('text=garage')).length, 1); assert.equal((await L('text=money.add')).length, 1)
  assert.deepEqual(await S.c.ok('GET', `/player-logs/facets?player=${id}`), { scripts: [{ name: 'my_core', n: 2 }, { name: 'garage', n: 1 }, { name: 'shop', n: 1 }], categories: ['job.set', 'money.add', 'money.remove', 'player.delete'].map((name) => ({ name, n: 1 })), characters: [{ name: 'ABC12345', n: 2 }, { name: 'XYZ99999', n: 1 }] })
  assert.ok((await S.c.ok('GET', '/player-logs/facets')).scripts.some((x: any) => x.name === 'moneybag')); assert.equal((await S.c.fails('GET', '/player-logs/facets?player=x')).status, 400)
  // Places: from the log, else from its details; nonsense is no place, and does not lose the log.
  const at = (name: string, coords: unknown, metadata?: unknown) => log(8, { ...base, category: 'place', message: name, coords, metadata }); await game.events(at('pier', { x: 100, y: 200, z: 5.5 }, { coords: { x: 9, y: 9, z: 9 } }), at('close', { x: 160, y: 280, z: 5 }), at('corner', { x: 190, y: 290, z: 5 }), at('left', null, { coords: { x: -300.25, y: 40, z: 1 } }), at('text', { x: '1', y: 2, z: 3 }), at('half', { x: 1 }), at('far out', { x: 1e9, y: 0, z: 0 }))
  const places = Object.fromEntries((await L('category=place')).map((r: any) => [r.message, r.x === null ? null : [r.x, r.y, r.z]])); assert.deepEqual(places, { pier: [100, 200, 5.5], close: [160, 280, 5], corner: [190, 290, 5], left: [-300.25, 40, 1], text: null, half: null, 'far out': null })
  assert.deepEqual(await msgs('near=100,200,100'), ['close', 'pier'], 'a circle, not a square'); assert.deepEqual(await msgs('near=-300.2,40,1'), ['left']); for (const q of ['near=1,2', 'near=a,b,c', 'near=1,2,-5', 'near=1e9,2,3']) assert.equal((await S.c.fails('GET', `/player-logs?${q}`)).status, 400, q)
  // Bad entries are refused or cut, and do not stop the ones after them.
  const n = (await L()).length, r = await game.events(log(8, null), log(8, 'text'), log(8, {}), log(8, { ...base, category: 5, message: 'x' }), log(8, { ...base, category: 'x', message: '   ' }), log(8, { ...base, category: ['x'], message: {} }), log(8, { category: 'x', message: 'no resource' }),
    log(8, { ...base, at: 9e15, category: 'c'.repeat(500), message: `a\n\u202Eb${'m'.repeat(9000)}`, metadata: { resource: 'big', citizenId: 'i'.repeat(500), x: 'y'.repeat(20_000) } }), log(8, { ...base, at: 'soon', category: 'after', message: 'still here', metadata: [1, 2] }))
  assert.equal(r.status, 200); const [after, big] = await L(); assert.equal((await L()).length, n + 2); assert.equal(after.message, 'still here'); assert.equal(after.metadata, null)
  assert.equal(big.category.length, 64); assert.equal(big.message.length, 2000); assert.ok(big.message.startsWith('a  b')); assert.equal(big.citizen_id.length, 64); assert.deepEqual(big.metadata, { resource: 'big', truncated: true }); assert.ok(big.at <= Date.now(), 'never in the future')
  await S.c.ok('POST', '/admins', { username: 'nologs', password: 'temporary-pass', permissions: ['players.view'] }); const c = await new Client(S.base).login('nologs', 'temporary-pass'); await c.ok('POST', '/password', { current: 'temporary-pass', next: 'nologs-new-password' }); for (const u of ['/player-logs', '/player-logs/facets']) assert.equal((await c.fails('GET', u)).status, 403); assert.equal((await new Client(S.base).fails('GET', '/player-logs')).status, 401)
  await game.events(log(8, { ...base, at: T - 91 * 86400, category: 'old', message: 'ancient' })); assert.deepEqual(await msgs('category=old'), ['ancient']); S.wt.logs.prune(90); assert.deepEqual(await msgs('category=old'), []); assert.deepEqual(await msgs('text=ancient'), []); assert.equal((await L(`player=${id}&category=money.`)).length, 2)
})
test('Discord webhooks: checked, encrypted, escaped, sent', async () => {
  const url = `http://127.0.0.1:${(discord.address() as any).port}/hook`; assert.equal((await S.c.fails('PUT', '/discord/webhooks/chat', { url: 'https://evil.example/x' })).status, 400); await S.c.ok('PUT', '/discord/webhooks/chat', { url })
  assert.ok(!JSON.stringify(S.wt.db.all('SELECT * FROM webhooks')).includes('127.0.0.1')); assert.ok(!JSON.stringify(await S.c.ok('GET', '/discord')).includes('127.0.0.1')); await S.c.ok('POST', '/discord/webhooks/chat/test')
  await game.events({ type: 'chat', id: 7, data: { text: '@everyone **hi**' } }); const h = await until(() => hooks.find((x) => x.body.embeds[0].title === 'Player7')); assert.deepEqual(h.body.allowed_mentions, { parse: [] }); assert.equal(h.body.embeds[0].description, '\\@everyone \\*\\*hi\\*\\*')
})
test('config: hidden from readers, conflicts caught, backed up, audited without secrets', async () => {
  const f = await S.c.ok('GET', '/config/server.cfg'); assert.equal(f.text, SERVER_CFG); assert.ok(f.problems.some((p: any) => /nothere/.test(p.message))); assert.equal((await S.c.raw('GET', '/api/config/..%2Fserver.cfg')).status, 404); assert.equal((await S.c.fails('GET', '/config/sixm-secrets.cfg')).status, 404)
  const next = f.text.replace('hunter22', 'hunter33'); await S.c.ok('PUT', '/config/server.cfg', { text: next, version: f.version }); assert.equal((await S.c.fails('PUT', '/config/server.cfg', { text: 'x', version: f.version })).status, 409); assert.ok(!JSON.stringify(await S.c.ok('GET', '/audit')).includes('hunter'))
  assert.match((await S.c.fails('PUT', '/config/server.cfg', { text: 'set a "b', version: (await S.c.ok('GET', '/config/server.cfg')).version })).message, /quote/); const pre = (await S.c.ok('GET', '/backups')).find((b: any) => b.kind === 'pre_save'); await S.c.ok('POST', `/backups/${pre.id}/restore`, { config: true, database: false }); assert.equal((await S.c.ok('GET', '/config/server.cfg')).text, SERVER_CFG)
})
test('websocket: origin, snapshot, delta, denied', async () => {
  const open = (h: any) => new Promise<WebSocket | number>((r) => { const w = new WebSocket(`${S.base.replace('http', 'ws')}/ws`, { headers: h }); w.on('open', () => r(w)).on('unexpected-response', (_q, x) => r(x.statusCode!)).on('error', () => {}) })
  assert.equal(await open({ cookie: S.c.cookie, origin: 'http://evil.example' }), 401); assert.equal(await open({ origin: S.base }), 401); const w = (await open({ cookie: S.c.cookie, origin: S.base })) as WebSocket, got: any[] = []; w.on('message', (m) => got.push(JSON.parse(String(m))))
  w.send(JSON.stringify({ t: 'sub', topic: 'journal' })); w.send(JSON.stringify({ t: 'sub', topic: 'nope' })); w.send('garbage'); await until(() => got.length >= 2); assert.equal(got[0].t, 'snapshot'); assert.equal(got[1].t, 'denied'); await game.events({ type: 'chat', id: 7, data: { text: 'live' } }); await until(() => got.some((m) => m.t === 'delta' && /live/.test(m.data.message)))
  w.send(JSON.stringify({ t: 'cmd', id: 'q', name: 'console.run', data: { line: 'status' } })); assert.equal((await until(() => got.find((m) => m.t === 'result'))).ok, false); w.close()
})
test('schedule: warns, then restarts; can be skipped', async () => {
  const { id } = await S.c.ok('POST', '/schedules', { timeOfDay: '06:00', days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], warnMinutes: [5, 1], preCommands: ['say bye'], enabled: true }), sv: any = S.wt.server, said: string[] = [], calls: string[] = [], a = S.wt.act.announce
  sv.state = 'running'; const at = S.wt.schedule.restartAt!; S.wt.act.announce = async (_x: any, t: string) => { said.push(t) }; sv.type = (c: string) => calls.push(c); sv.restart = async () => { calls.push('restart') }
  for (const left of [301, 299, 200, 59, 58, 3, 0]) await S.wt.schedule.tick(at - left * 1000); assert.deepEqual(said, ['The server restarts in 5 minutes.', 'The server restarts in 1 minute.']); assert.deepEqual(calls, ['say bye', 'restart'])
  const next = S.wt.schedule.restartAt!; assert.ok(next > at); await S.c.ok('POST', `/schedules/${id}/skip`, { skip: true }); assert.equal(S.wt.schedule.restartAt, next, 'the next one is skipped'); S.wt.act.announce = a; delete sv.type; delete sv.restart; await S.c.ok('DELETE', `/schedules/${id}`)
})
test('backup: full restore brings the database back', async () => {
  await S.c.ok('POST', '/players/1/notes', { body: 'kept' }); const { id } = await S.c.ok('POST', '/backups'); await S.c.ok('POST', '/players/1/notes', { body: 'lost' }); await S.c.ok('POST', `/backups/${id}/restore`, { config: false, database: true })
  assert.deepEqual((await S.c.ok('GET', '/players/1')).notes.map((n: any) => n.body), ['kept']); assert.equal((await S.c.ok('GET', '/audit/verify')).ok, true); assert.ok((await S.c.ok('GET', '/backups')).some((b: any) => b.kind === 'pre_restore'))
  const zip = readFileSync(S.wt.backups.file(id).path); assert.ok(!zip.includes(Buffer.from('secret.key'))); void join
})
