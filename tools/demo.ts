// Watchtower by marksmanx
// Fills a throwaway Watchtower with invented players, so that the panel can be looked at without a real server full of people.
// It starts a real, empty ZexM server on port 30195 in a temp folder. Usage: node tools/demo.ts <folder>
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createApp } from '../packages/daemon/src/app.ts'
import { builtinRecipes, deploy, findPackage } from '../packages/daemon/src/recipes.ts'
import { Client, FakeResource } from '../packages/daemon/test/helpers.ts'

const root = resolve(process.argv[2] ?? 'demo'), PASS = 'demo-only-password', port = 40199
if (existsSync(root) && existsSync(join(root, 'data'))) throw new Error('Choose a new folder.')
const wt = await createApp({ dataDir: join(root, 'data'), host: '127.0.0.1', port })
const now = Date.now(), H = 3600_000
for (let t = now - 24 * H; t < now; t += 60_000) {   // a day of measurements, with a restart in it
  const hour = new Date(t).getHours() + new Date(t).getMinutes() / 60, wave = Math.max(0, Math.sin(((hour - 9) / 15) * Math.PI)), up = !(hour > 6 && hour < 6.1)
  wt.db.run('INSERT INTO telemetry(at,cpu_percent,memory_mb,script_delay_ms,players,host_cpu_percent,host_memory_percent,worst_delay_ms) VALUES (?,?,?,?,?,?,?,?)', t, up ? 4 + wave * 30 + Math.random() * 5 : null, up ? 180 + wave * 160 + Math.random() * 6 : null, up ? 0.6 + wave * 2 + (Math.random() > 0.985 ? 9 : Math.random() * 0.6) : null, up ? Math.round(wave * 26) : 0, 11 + wave * 28 + Math.random() * 7, 38 + wave * 17 + Math.sin(t / 5e6) * 3, up ? 4 + wave * 9 + (Math.random() > 0.985 ? 70 : Math.random() * 5) : null)
}
const base = await wt.listen(), c = new Client(base), r = await c.ok('POST', '/claim', { pin: wt.auth.newPin(), username: 'owner', password: PASS }); c.csrf = r.csrf
const f = await deploy(builtinRecipes().find((x) => x.id === 'vanilla')!, join(root, 'server'), { name: 'Vespertine Roleplay' }, [dirname(findPackage([])!)], () => {})
const cfg = join(f.dir, 'server.cfg'); writeFileSync(cfg, readFileSync(cfg, 'utf8').replaceAll(':30120', ':30195'))
const add = (n: string, code: string) => { const d = join(f.dir, 'resources', n); mkdirSync(d); writeFileSync(join(d, 'fxmanifest.lua'), `fx_version 'cerulean'\ngame 'gta5'\ndescription 'Demo script'\nversion '1.2.0'\nserver_script 'main.lua'\n`); writeFileSync(join(d, 'main.lua'), code); writeFileSync(cfg, readFileSync(cfg, 'utf8') + `\nensure ${n}\n`) }
add('garage', "print('^2[SUCCESS]^7 48 vehicles loaded')\nCreateThread(function() while true do Wait(9000) local car = nil\n print(car.plate) end end)\n"); add('fuel', "print('[INFO] 16 stations open')\nCreateThread(function() while true do Wait(4000) print('[WARN] [fuel] station 4 is low: ' .. math.random(5, 20) .. ' litres') end end)\n"); add('phone', "print('\\27[36mphone\\27[0m ready, \\27[1mversion 1.2.0\\27[0m')\nCreateThread(function() while true do Wait(6000) print('[CHAT] Marisol Vega: anyone near the marina?') end end)\n")
wt.settings.patch({ server: { ...f, startDatabase: false, address: 'play.vespertine.example:30120' }, moderation: { appealUrl: 'https://discord.gg/example' } }); await wt.server.start()

const fake = new FakeResource(base, readFileSync(join(root, 'data', 'bridge.token'), 'utf8').trim())
const names = ['Marisol Vega', 'dex_ortiz', 'Kofi Mensah', 'Nightjar', 'Priya N.', 'Tomasz Wilk', 'BluntForce', 'Ada Lindqvist', 'el_gato_92', 'Junpei', 'Sable', 'Rosalind K.', 'Old Man Pike', 'xX_drift_Xx']
const lic = (i: number) => `license:${(i + 11).toString(16).padStart(2, '0').repeat(20)}`, person = (i: number) => ({ id: i + 1, name: names[i], identifiers: [lic(i), `license2:${lic(i).slice(8)}`, `net:${1000 + i}`] })
await fake.start(names.slice(0, 9).map((_, i) => person(i)))
const caps = Object.fromEntries(['player.freeze', 'player.heal', 'player.god', 'player.noclip', 'player.invisible', 'player.spectate', 'player.names', 'player.teleport', 'player.bucket', 'vehicle.spawn', 'vehicle.repair', 'vehicle.delete', 'world.clear', 'world.time', 'world.weather'].map((k) => [k, { state: 'ready' }]))
Object.assign(caps, { 'player.drunk': { state: 'setting_off', setting: '6m_demarches 1' }, 'player.fire': { state: 'setting_off', setting: '6m_feu_script 1' }, 'vehicle.refuel': { state: 'missing', note: 'ZexM has no fuel function.' }, 'self.superjump': { state: 'missing', note: 'ZexM has no super jump function.' }, 'player.attack': { state: 'missing' }, 'ban.hardware': { state: 'missing', note: 'ZexM does not give servers an IP address or hardware ID.' } })
const state = () => fake.call('/events', { events: [], state: { delay: 0.8 + Math.random(), interval: 5, worst: 6 + Math.random() * 8, resources: { chat: 'started', garage: 'started', fuel: 'started', phone: 'started' }, caps, players: names.slice(0, 9).map((_, i) => ({ id: i + 1, ping: 24 + i * 9, bucket: i === 7 ? 3 : 0, x: 120 + i * 31.4, y: -880.2 + i * 12, z: 29.7, alive: i !== 5, frozen: false, refusals: 0 })) } })
await state(); setInterval(state, 5000)
const ev = (type: string, id: number, data: object, ago: number) => ({ type, id: id + 1, at: now - ago * 60_000, data })
for (let i = 9; i < 14; i++) await fake.events({ type: 'join', ...person(i), at: now - (200 - i) * 60_000 }, ev('leave', i, { reason: 'Disconnected' }, 120 - i * 3))
await fake.events(ev('chat', 1, { text: 'anyone selling a boat near the marina?' }, 14), ev('chat', 4, { text: 'I am, but it only turns left' }, 13), ev('death', 5, { killer: 7, weapon: 'WEAPON_PISTOL', distance: 18.4, cause: 'bullet' }, 11), ev('explosion', 6, { kind: 'grenade' }, 10), ev('chat', 2, { text: '/me waves from the pier' }, 6), ev('chat', 8, { text: 'staff please, someone is ramming cars at the hospital' }, 3))
const people = (await c.ok('GET', '/players?sort=first')).rows, by = (n: string) => people.find((p: any) => p.name === n)?.id
await c.ok('POST', `/players/${by('BluntForce')}/warn`, { reason: 'Explosives in the safe zone. Next time is a ban.' }); await c.ok('POST', `/players/${by('Tomasz Wilk')}/warn`, { reason: 'Talking out of character during a scene' })
await c.ok('POST', `/players/${by('BluntForce')}/notes`, { body: 'Third complaint this week about grenades at the hospital. Watch before banning.', pinned: true })
await c.ok('POST', '/bans', { playerId: by('xX_drift_Xx'), reason: 'Ramming players on purpose', durationSeconds: 3 * 86400, note: 'Clip from Rosalind', evidence: [{ url: 'https://example.com/clip/8812' }] }); await c.ok('POST', '/bans', { playerId: by('Old Man Pike'), reason: 'Selling in-game money for real money', durationSeconds: null })
const b = await c.ok('POST', '/bans', { playerId: by('BluntForce') && by('Sable'), reason: 'Mistaken identity', durationSeconds: 86400 }); await c.ok('POST', `/bans/${b.id}/revoke`, { reason: 'Wrong player, sorry' })
await c.ok('POST', '/players/' + by('Ada Lindqvist') + '/whitelist', { on: true }); await c.ok('POST', '/schedules', { timeOfDay: '06:00', days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], warnMinutes: [30, 15, 5, 1], preCommands: ['say saving'], enabled: true })
await c.ok('POST', '/admins', { username: 'rosalind', password: 'temporary-1234', permissions: ['players.view', 'players.kick', 'warns.create', 'logs.view'] }); await c.ok('POST', '/backups')
await c.ok('PUT', '/whitelist/mode', { mode: 'approved' }); await fake.call('/connect', { name: 'Newcomer Lou', identifiers: ['license:' + 'ee'.repeat(20)] }).catch(() => {})
await c.ok('PUT', '/templates', [['Cheating', 'Using a cheat or modified game', null], ['Ramming', 'Ramming other players on purpose', 172800], ['Harassment', 'Harassing another player', 604800], ['Ban evasion', 'Returning on another account', null]].map(([label, reason, durationSeconds]) => ({ label, reason, durationSeconds })))
await c.ok('POST', '/restart-in', { minutes: 60 })
console.log(`READY ${base} owner ${PASS}`)
const end = async () => { await fake.stop(); await wt.server.stop().catch(() => {}); await wt.close(); process.exit(0) }
process.on('SIGINT', end).on('SIGTERM', end); setInterval(() => { if (existsSync(join(root, 'STOP'))) void end() }, 500)
