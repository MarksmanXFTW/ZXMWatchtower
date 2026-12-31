// Watchtower by marksmanx
// Runs the real server scripts of the resource in Lua 5.4, against the real daemon, with a stand-in for ZexM.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { LuaFactory } from 'wasmoon'
import { setup, until } from './helpers.ts'

const HERE = import.meta.dirname, RES = join(HERE, '..', '..', '..', 'resource', 'watchtower'), factory = new LuaFactory()
const lic = (c: string) => `license:${c.repeat(40)}`
class Sixm {
  lua: any; timer?: NodeJS.Timeout; error: Error | null = null; #inbox: [number, number, string][] = []; #off = false; #cut = new AbortController(); skew = 0; kvp: any
  get offline() { return this.#off }
  set offline(v: boolean) { this.#off = v; if (v) { this.#cut.abort(); this.#cut = new AbortController() } }   // open requests fail too
  async boot(env: Record<string, string>, before = '') {
    this.lua = await factory.createEngine(); const g = this.lua.global
    g.set('env', env); g.set('clock', () => Math.round(performance.now()) + this.skew); g.set('jsonDecode0', (t: string) => JSON.parse(t))
    // JSON is written in Lua, so that empty tables and numbers behave as in a Lua server.
    await this.lua.doString(readFileSync(join(HERE, 'json.lua'), 'utf8'))
    g.set('httpStart', (id: number, url: string, body: string, auth: string) => { const done = (s: number, t: string) => this.#inbox.push([id, s, t]); if (this.offline) return done(0, ''); fetch(url, { method: 'POST', body, signal: this.#cut.signal, headers: { 'content-type': 'application/json', authorization: auth } }).then(async (r) => done(r.status, await r.text()), () => done(0, '')) })
    let cur: [number, number, string] | undefined; g.set('take', () => { cur = this.#inbox.shift(); return !!cur }); g.set('part', (i: number) => cur![i]!)
    await this.lua.doString('function httpNext() if not take() then return nil end return part(0), part(1), part(2) end')
    await this.lua.doString(readFileSync(join(HERE, 'sixm.lua'), 'utf8')); await this.lua.doString(before)
    for (const f of ['shared/rules', 'server/link', 'server/door', 'server/actions', 'server/journal', 'server/logger', 'server/exports', 'server/main']) await this.lua.doString(readFileSync(join(RES, `${f}.lua`), 'utf8'))
    this.timer = setInterval(() => { try { this.lua.doStringSync('tick()') } catch (e) { this.error ??= e as Error; clearInterval(this.timer) } }, 5)
  }
  run(code: string) { if (this.error) throw this.error; return this.lua.doStringSync(code) }
  get(name: string) { return JSON.parse(this.run(`return dump('${name}')`)) }
  join(id: number, name: string, l: string) { this.run(`players[${id}] = { name = '${name}', ids = { '${l}', 'net:abc' }, x = ${id * 10}.0 } raise('playerJoining', ${id})`) }
  calls(name: string) { return this.get('calls').filter?.((c: any) => c.name === name) ?? [] }
  sent(name: string, id?: number) { return (this.get('sent').filter?.((c: any) => c.name === name && (id === undefined || c.id === id)) ?? []) as any[] }
  async door(name: string, l: string) { this.run(`R = connect('${name}', { '${l}', 'net:abc' })`); await until(() => this.run('return R.done')); return (this.run('return R.why') ?? undefined) as string | undefined }
  async act(id: number, action: string, target: number | null = null, data = '{}') { const seq = Math.floor(Math.random() * 1e9); this.run(`fromClient('wt:action', ${id}, ${seq}, '${action}', ${target ?? 'nil'}, ${data})`); return (await until(() => this.sent('wt:result', id).find((r) => r.args[0] === seq))).args[1] }
  stop() { clearInterval(this.timer); if (this.error) throw this.error; this.lua.global.close() }
}
const ON = "convars = { ['6m_natives_joueur'] = '1', ['6m_outils'] = '1', ['6m_demarches'] = '1', ['6m_feu_script'] = '1' }"
const start = async (t: { after: (f: () => unknown) => void }, before = ON) => { const w = await setup(), s = new Sixm(); t.after(async () => { try { s.stop() } finally { await w.done() } }); await s.boot({ WT_BRIDGE_URL: `${w.base}/bridge/v1`, WT_BRIDGE_TOKEN: w.wt.bridgeToken }, before);  await until(() => w.wt.bridge.up); return { ...w, s } }

test('every Lua file parses, and the manifest lists files that exist', async () => {
  const lua = await factory.createEngine()
  const files = readdirSync(RES, { recursive: true }).map(String).filter((f) => f.endsWith('.lua')); assert.ok(files.length >= 7)
  for (const f of files) { lua.global.set('src', readFileSync(join(RES, f), 'utf8')); const e = await lua.doString('local f, e = load(src) return e'); assert.ok(!e, `${f}: ${e}`) }
  const m = readFileSync(join(RES, 'fxmanifest.lua'), 'utf8'); for (const [, f] of m.matchAll(/'((?:server|client|shared)\/[\w.]+)'/g)) assert.ok(files.includes(join(f!)), f)
  lua.global.close()
})
test('door: banned, revoked, and the same answers while Watchtower is away', { timeout: 30_000 }, async (t) => {
  const { s, c, wt } = await start(t), bad = lic('a'), good = lic('b')
  assert.equal(await s.door('Good', good), undefined)
  const b = await c.ok('POST', '/bans', { identifiers: [bad], reason: 'Aimbot', durationSeconds: 86400 })
  assert.match((await s.door('Bad', bad))!, new RegExp(`${b.public_id}[\\s\\S]*Aimbot`))
  const copy = await until(() => s.get('engineBans')[0]); assert.equal(copy.license, bad); assert.match(copy.duration, /^144[01]m$/); await until(() => (wt.db.get('SELECT engine_ban_id FROM bans WHERE id=?', b.id) as any).engine_ban_id === copy.id)
  s.offline = true; s.run('Link.up = false')
  const off = (await s.door('Bad', bad))!; assert.match(off, /WT-BAN/); assert.match(off, /Reason: Aimbot/); assert.match(off, /Ends in (1 d 0 h|23 h)/); assert.equal(await s.door('Stranger', lic('c')), undefined)
  s.run("Link.config.whitelist = 'approved'"); assert.match((await s.door('Stranger', lic('c')))!, /whitelist/); assert.equal(await s.door('Good', good), undefined, 'let in before')
  s.run('Link.config.failClosed = true'); assert.match((await s.door('Good', good))!, /try again/)
  await c.ok('POST', `/bans/${b.id}/revoke`, { reason: 'Appeal accepted' })   // the server did not hear it
  s.offline = false; await until(() => s.get('engineBans').length === 0, 9000); assert.equal(await s.door('Bad', bad), undefined); assert.equal((wt.db.get('SELECT engine_ban_id FROM bans WHERE id=?', b.id) as any).engine_ban_id, null); assert.equal(wt.mod.activeBans().length, 0, 'the copy did not come back')
 
})
test('bans and unbans made with another tool are followed', { timeout: 30_000 }, async (t) => {
  const { s, c, wt } = await start(t), l = lic('d')
  s.run(`CreateThread(function() BanPlayer('${l}', 'perm', 'Made with ZEX', 'Rosa') end)`); const b = await until(() => wt.mod.activeBans()[0]); assert.equal(b.reason, 'Made with ZEX'); await until(() => (wt.db.get('SELECT engine_ban_id FROM bans WHERE id=?', b.id) as any).engine_ban_id === 1)
  s.run('CreateThread(function() UnbanPlayer(1) end)'); await until(() => wt.mod.activeBans().length === 0); assert.equal((await c.ok('GET', '/bans?status=revoked')).rows.length, 1)
})
test('a warning waits for the page, holds the player, and cannot be skipped', { timeout: 30_000 }, async (t) => {
  const { s, c, wt } = await start(t); await c.ok('PATCH', '/settings', { moderation: { warnHoldSeconds: 3 } }); s.join(2, 'Rude', lic('e')); const id = (await until(() => wt.bridge.online.get(2))).playerId
  await until(() => s.run('return Link.config.warnHoldSeconds') === 3, 8000)
  const w = await c.ok('POST', `/players/${id}/warn`, { reason: 'Language' }); await new Promise((r) => setTimeout(r, 100)); assert.equal(s.sent('wt:warn').length, 0)
  const row = async () => (await c.ok('GET', `/players/${id}`)).warns[0]; assert.equal((await row()).delivered_at, null)
  s.run("fromClient('wt:ready', 2)"); assert.equal(s.sent('wt:warn', 2).length, 1); assert.deepEqual(s.calls('SetPlayerFrozen').at(-1).args, [2, true]); await until(async () => (await row()).delivered_at)
  s.run(`fromClient('wt:warn_ack', 2, ${w.id})`); assert.equal((await row()).acknowledged_at, null, 'too early'); assert.equal(s.sent('wt:warn', 2).length, 2, 'shown again')
  s.skew += 3000; s.run(`fromClient('wt:warn_ack', 2, ${w.id})`); await until(async () => (await row()).acknowledged_at); assert.deepEqual(s.calls('SetPlayerFrozen').at(-1).args, [2, false])
})
test('menu: only linked admins, only their permissions, every action', { timeout: 30_000 }, async (t) => {
  const { s, c, wt } = await start(t); const boss = lic('f'); await c.ok('PATCH', `/admins/${(await c.ok('GET', '/admins'))[0].id}`, { license: boss }); await c.ok('POST', '/admins', { username: 'helper', password: 'temporary-1', license: lic('1'), permissions: ['menu.open', 'players.view'] })
  s.join(1, 'Boss', boss); s.join(2, 'Player', lic('2')); s.join(3, 'Helper', lic('1')); await until(() => wt.bridge.online.size === 3)
  s.run("fromClient('wt:action', 2, 1, 'self.god', nil, { on = true })"); assert.match(s.sent('wt:result', 2)[0].args[1].error, /Open the menu/)
  s.run("fromClient('wt:menu', 2) fromClient('wt:menu', 1) fromClient('wt:menu', 3)"); const m = (await until(() => s.sent('wt:menu', 1)[0])).args[0]; assert.equal(m.admin, 'owner'); assert.equal(m.players.length, 3); assert.equal(m.caps['self.superjump'].state, 'missing'); assert.equal(m.caps['player.freeze'].state, 'ready'); assert.equal(m.caps['log.explosion'].setting, '6m_synchro_explosions 1')
  await until(() => s.sent('wt:menu', 3)[0]); assert.equal(s.sent('wt:menu', 2).length, 0, 'a normal player gets nothing')
  assert.equal((await s.act(3, 'player.freeze', 2, '{ on = true }')).ok, false); assert.equal(s.calls('SetPlayerFrozen').length, 0); assert.ok(wt.logs.searchAudit({}).some((a) => a.outcome === 'denied' && a.action === 'game.player.freeze'))
  const ok = async (a: string, t: number | null, d: string, fn?: string) => { const r = await s.act(1, a, t, d); assert.equal(r.ok, true, `${a}: ${r.error}`); if (fn) assert.ok(s.calls(fn).length, `${a} calls ${fn}`); return r }
  await ok('self.noclip', null, '{ on = true, speed = 2 }', 'SetPlayerNoclip'); assert.deepEqual(s.calls('SetPlayerNoclip')[0].args.slice(0, 2), [1, true]); await ok('self.god', null, '{ on = true }', 'SetPlayerInvincible'); await ok('self.invisible', null, '{ on = true }', 'HidePlayer')
  assert.equal((await ok('self.names', null, '{ on = true }', 'SetPlayerNameTag')).self.names, true); assert.deepEqual(s.calls('SetPlayerNameTag')[0].args[1].viewers, [1]); await ok('self.heal', null, '{}', 'SetPlayerHealth'); s.run('players[1].dead = true'); await ok('self.heal', null, '{}', 'RevivePlayer'); s.run('players[1].dead = nil')
  await ok('self.bucket', null, '{ bucket = 7 }', 'SetPlayerRoutingBucket'); await ok('player.goto', 2, '{}', 'TeleportPlayer'); assert.equal(s.run('return GetPlayerRoutingBucket(1)'), 0, 'follows into their dimension'); await ok('tp.back', null, '{}'); assert.equal((await s.act(1, 'tp.back')).ok, false)
  await ok('player.bring', 2, '{}'); assert.equal(s.calls('TeleportPlayer').at(-1).args[0], 2); await ok('tp.coords', null, '{ x = 1, y = 2, z = 3 }'); assert.equal((await s.act(1, 'tp.coords', null, '{ x = 0/0, y = 2, z = 3 }')).ok, false); await ok('tp.waypoint', null, '{ x = 5, y = 6, z = 0 }'); assert.equal(s.calls('TeleportPlayer').at(-1).args[4].ground, true)
  await ok('vehicle.spawn', null, "{ model = 'Futo' }"); assert.deepEqual(s.sent('wt:do', 1).at(-1).args, ['spawn', { model: 'futo' }]); assert.equal((await s.act(1, 'vehicle.spawn', null, "{ model = 'a b;' }")).ok, false)
  assert.match((await s.act(1, 'vehicle.repair')).error, /Sit in a vehicle/); s.run('entities = { { id = 76, x = 12.0, y = 0.0, z = 0.0 }, { id = 77, x = 13.0, y = 0.0, z = 0.0 }, { id = 78, x = 900.0, y = 0.0, z = 0.0 } }'); await ok('vehicle.repair', null, '{}', 'RepairVehicle'); assert.deepEqual(s.calls('RepairVehicle')[0].args, [76])
  const cl = await ok('world.clear', null, '{ radius = 100, vehicles = true }', 'ClearArea'); assert.equal(cl.extra.removed, 1, 'occupied and far cars stay'); await ok('world.time', null, '{ hour = 13, minute = 30 }', 'SetWorldTime'); await ok('world.freeze_time', null, '{ on = true }', 'FreezeWorldTime'); await ok('world.weather', null, "{ name = 'am_rain' }", 'SetWorldWeather'); assert.equal((await s.act(1, 'world.weather', null, "{ name = 'xmas' }")).ok, false)
  await ok('player.freeze', 2, '{ on = true }', 'SetPlayerFrozen'); await ok('player.spectate', 2, '{ on = true }', 'SetPlayerSpectate'); s.run("raise('sixm:spectateStopped', 0, 1, 2, 'left')"); await ok('player.drunk', 2, '{}', 'SetPlayerWalkStyle'); await ok('player.fire', 2, '{}', 'StartEntityFire'); assert.equal((await ok('all.heal', null, '{}')).extra.count, 3)
  assert.match((await s.act(1, 'self.superjump', null, '{ on = true }')).error, /Awaiting|error/); assert.match((await s.act(1, 'vehicle.refuel')).error, /Awaiting/)
  s.run("refuse = { SetPlayerSpectate = 'other_instance' }"); assert.match((await s.act(1, 'player.spectate', 2, '{ on = true }')).error, /another dimension/)
  assert.equal((await ok('favorite.add', null, "{ label = 'Pier', x = 1, y = 2, z = 3 }")).extra.favorites.length, 1); await ok('all.announce', null, "{ text = 'Hello' }"); await until(() => s.sent('wt:announce').length); await ok('player.message', 2, "{ text = 'Hi' }"); await until(() => s.sent('wt:message', 2).length)
  const ban = await ok('player.ban', 2, "{ reason = 'Bye', durationSeconds = 3600 }"); assert.match(ban.extra.ban, /WT-BAN/); await until(() => s.calls('DropPlayer').length); assert.match(s.calls('DropPlayer')[0].args[1], /Bye/); await until(() => wt.bridge.online.size === 2)
})
test('exports: another staff menu gets the same admins, rights, bans and history', { timeout: 30_000 }, async (t) => {
  const { s, c, wt } = await start(t); const boss = lic('f'); await c.ok('PATCH', `/admins/${(await c.ok('GET', '/admins'))[0].id}`, { license: boss })
  const helper = await c.ok('POST', '/admins', { username: 'helper', password: 'temporary-1', license: lic('1'), permissions: ['menu.open', 'warns.create'] })
  s.join(1, 'Boss', boss); s.join(2, 'Rude', lic('2')); s.join(3, 'Helper', lic('1')); await until(() => wt.bridge.online.size === 3)
  const call = async (code: string) => { s.run(`X = nil CreateThread(function() X = { r = table.pack(${code}) } end)`); await until(() => s.run('return X ~= nil')); return s.get('X').r as any }
  const at = (r: any, i: number) => (Array.isArray(r) ? r[i - 1] : r[String(i)])
  const a = at(await call('shared.GetAdmin(1)'), 1); assert.equal(a.username, 'owner'); assert.equal(a.master, true)
  const h = at(await call('shared.GetAdmin(3)'), 1); assert.deepEqual([...h.permissions].sort(), ['menu.open', 'warns.create']); assert.equal(at(await call('shared.GetAdmin(2)'), 1), false)
  assert.equal(at(await call("shared.Act(3, 'player.warn', 2, { reason = 'Language' })"), 1), true); assert.match(at(await call("shared.Act(3, 'player.ban', 2, { reason = 'x', durationSeconds = 60 })"), 2), /permission/); assert.match(at(await call("shared.Act(2, 'player.kick', 1, { reason = 'x' })"), 2), /permission/)
  assert.match(at(await call("shared.Staff(3, 'bans')"), 2), /permission/); assert.match(at(await call("shared.Staff(2, 'admins')"), 2), /permission/)
  assert.equal(at(await call("shared.Staff(1, 'note', { serverId = 2, text = 'Watch them' })"), 1), true)
  const one = at(await call("shared.Staff(1, 'history', { serverId = 2 })"), 2); assert.equal(one.warns[0].reason, 'Language'); assert.equal(one.warns[0].author, 'helper'); assert.equal(one.notes[0].body, 'Watch them')
  assert.equal(at(await call(`shared.Staff(1, 'unwarn', { id = ${one.warns[0].id} })`), 1), true); assert.ok(at(await call("shared.Staff(1, 'history', { serverId = 2 })"), 2).warns[0].revoked)
  assert.match(at(await call("shared.Act(1, 'player.ban', 2, { reason = 'Bye', durationSeconds = 3600 })"), 3).ban, /WT-BAN/); await until(() => wt.bridge.online.size === 2)
  const list = at(await call("shared.Staff(1, 'bans', { status = 'active' })"), 2); assert.equal(list.rows[0].player, 'Rude'); assert.equal(list.active, 1)
  assert.equal(at(await call(`shared.Staff(1, 'unban', { id = ${list.rows[0].id}, reason = 'Mistake' })`), 1), true); assert.equal(wt.mod.activeBans().length, 0)
  const known = at(await call("shared.Staff(1, 'players', { text = 'Rude' })"), 2); assert.equal(at(await call(`shared.Staff(1, 'ban', { playerId = ${known[0].playerId}, reason = 'Again', permanent = true })`), 1), true, 'somebody who left'); assert.equal(wt.mod.activeBans()[0]!.expires_at, null)
  assert.match(at(await call("shared.Staff(1, 'logs', { category = 'moderation' })"), 2)[0].message, /banned/); assert.equal(at(await call("shared.Staff(1, 'admins')"), 2).length, 2)
  s.run("changes = 0 AddEventHandler('watchtower:adminsChanged', function() changes = changes + 1 end)"); await c.ok('PATCH', `/admins/${helper.id}`, { permissions: ['menu.open'] }); await until(() => s.run('return changes') === 1, 9000)
  assert.deepEqual(at(await call('shared.GetAdmin(3)'), 1).permissions, ['menu.open']); s.offline = true; const off = await call('shared.GetAdmin(1)'); assert.match(at(off, 2), /not answering/)
})
test('journal: chat, deaths once, explosions; events are kept while Watchtower is away', { timeout: 30_000 }, async (t) => {
  const { s, wt } = await start(t); s.join(1, 'Ann', lic('3')); s.join(2, 'Bob', lic('4')); await until(() => wt.bridge.online.size === 2)
  s.run("raise('chatMessage', 0, 1, 'Ann', 'hello') raise('sixm:playerKilled', 0, 2, 1, { weaponName = 'Pistol' }) raise('sixm:playerDied', 0, 2, { cause = 'bullet', killer = 1 }) raise('sixm:explosion', 0, 0, { type = 'GRENADE' })")
  await until(() => wt.logs.search({ category: 'explosion' }).length === 1); assert.equal(wt.logs.search({ category: 'death' }).length, 1); assert.match(wt.logs.search({ category: 'death' })[0]!.message, /Ann killed Bob with Pistol/); assert.match(wt.logs.search({ category: 'chat' })[0]!.message, /Ann: hello/)
  s.offline = true; s.run("Link.up = false raise('chatMessage', 0, 1, 'Ann', 'while away')"); await new Promise((r) => setTimeout(r, 300)); s.offline = false; await until(() => wt.logs.search({ text: 'while away' }).length === 1, 9000)
})
const LOG = "invoker = 'shop' function log(...) return shared.Log(...) end"
test('logger: another script writes, details are cleaned, and nothing can spoil a batch', { timeout: 30_000 }, async (t) => {
  const { s, wt } = await start(t, LOG), rows = () => wt.logs.searchPlayer().rows; s.join(1, 'Ann', lic('3')); await until(() => wt.bridge.online.size === 1)
  s.run(`log(1, 'money.add', 'Ann\\nreceived 50', { citizenId = 'ABC12345', amount = 50, bad = 0/0, huge = 1/0, f = print, at = vector3(1.0, 2.0, 3.0), list = { 1, 2 } })
    local loop = {} loop.me = loop log(0, 'loop', 'a loop', loop)
    log(nil, 'big', ('m'):rep(9000), { citizenId = 'ABC12345', a = { ('z'):rep(900), ('z'):rep(900), ('z'):rep(900), ('z'):rep(900) } }) log(0, 'bare', 'no details')`)
  assert.equal(s.run("return log(1, nil, 'x')"), false); assert.equal(s.run("return log(1, 'x', 'x', 'text')"), false)
  await until(() => rows().length === 4); const [bare, big, loop, money] = rows() as any[]
  assert.equal(money.message, 'Ann received 50'); assert.equal(money.resource, 'shop'); assert.equal(money.script, 'shop'); assert.equal(money.player_name, 'Ann'); assert.deepEqual([money.x, money.y, money.z], [10, 0, 0]); assert.equal(money.license, '3'.repeat(40)); assert.equal(money.citizen_id, 'ABC12345')
  assert.equal(money.metadata.amount, 50); assert.deepEqual(money.metadata.list, [1, 2]); assert.equal(typeof money.metadata.bad, 'string'); assert.ok(Math.abs(money.at - Date.now()) < 10_000)
  assert.equal(loop.category, 'loop'); assert.equal(big.message.length, 1000); assert.deepEqual(big.metadata, { citizenId: 'ABC12345', truncated: true }); assert.equal(bare.metadata, null); assert.equal(bare.player_name, null)
  s.offline = true; s.run("Link.up = false log(0, 'later', 'while away')"); await new Promise((r) => setTimeout(r, 300)); s.offline = false; await until(() => rows()[0]!.category === 'later', 9000)
})
test('logger: without a connection the logs go to the console', { timeout: 30_000 }, async (t) => {
  const s = new Sixm(); t.after(() => s.stop()); await s.boot({}, LOG); assert.equal(s.run("return log(0, 'money.add', 'one\\ntwo')"), true); assert.match(s.get('prints').join('|'), /\[shop\] money\.add one two/)
})
test('logger: import.lua sends to Watchtower, or to the console when it is stopped', { timeout: 30_000 }, async (t) => {
  const { s, wt } = await start(t, LOG); s.run("exports.watchtower = { Log = function(_, ...) return shared.Log(...) end }"); s.run(readFileSync(join(RES, 'import.lua'), 'utf8'))
  assert.equal(s.run("return Logger.log(0, 'job.set', 'hired')"), true); await until(() => wt.logs.searchPlayer().rows[0]?.category === 'job.set')
  s.run("function GetResourceState() return 'stopped' end Logger.log(0, 'job.set', 'on the console')"); assert.match(s.get('prints').join('|'), /on the console/)
})
test('missing functions and settings are reported, never called blindly', { timeout: 30_000 }, async (t) => {
  const { s, wt } = await start(t, "missing = { SetPlayerNoclip = true }"); assert.equal(wt.bridge.caps['player.noclip']!.state, 'missing'); assert.equal(wt.bridge.caps['player.freeze']!.state, 'setting_off'); assert.equal(wt.bridge.caps['player.freeze']!.setting, '6m_natives_joueur 1'); assert.equal(s.calls('SetPlayerFrozen').length, 0)
})
