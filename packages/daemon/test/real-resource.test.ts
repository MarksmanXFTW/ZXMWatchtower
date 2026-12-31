// Watchtower by marksmanx
// The finished resource inside the real 6m-serveur.exe: started by Watchtower, started by someone else, and with HTTPS.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { createApp } from '../src/app.ts'
import { builtinRecipes, deploy, findPackage } from '../src/recipes.ts'
import { temp, until } from './helpers.ts'

const pkg = process.platform === 'win32' ? findPackage([]) : null, skip = pkg ? false : 'no ZexM server package on this PC'
const errors = (lines: string[]) => lines.filter((l) => /watchtower/i.test(l) && /erreur|error|attempt to|traceback|\.lua:\d+/i.test(l))
async function build(port: number, managed: boolean, tls?: { key: string; cert: string }) {
  const t = temp(), wt = await createApp({ dataDir: join(t.dir, 'data'), host: '127.0.0.1', port: 0, tls }); await wt.listen()
  const f = await deploy(builtinRecipes().find((r) => r.id === 'vanilla')!, join(t.dir, 'server'), { name: 'Watchtower test' }, [dirname(pkg!)], () => {})
  const p = join(f.dir, 'server.cfg'); writeFileSync(p, readFileSync(p, 'utf8').replaceAll(':30120', `:${port}`)); wt.settings.patch({ server: { ...f, managed, startDatabase: false } }); wt.install(['server.cfg', 'config.cfg'])
  return { t, wt, f }
}
test('started by Watchtower: connects, reports its tools, bans and unbans in ZexM itself', { skip, timeout: 60_000 }, async () => {
  const { t, wt, f } = await build(30193, true)
  try {
    await wt.server.start(); const text = () => wt.server.lines.map((l) => l.text)
    await until(() => wt.bridge.up, 15_000).catch(() => { throw new Error(text().slice(-40).join('\n')) }); await until(() => wt.bridge.heartbeat()?.delay != null, 12_000)
    assert.deepEqual(errors(text()), []); const caps = wt.bridge.caps; for (const k of ['player.freeze', 'player.noclip', 'player.spectate', 'player.names', 'player.teleport', 'player.drunk', 'player.fire', 'vehicle.repair', 'vehicle.delete', 'world.clear', 'world.time', 'world.weather', 'log.explosion']) assert.equal(caps[k]?.state, 'ready', `${k}: ${JSON.stringify(caps[k])}`)
    assert.equal(caps['self.superjump']!.state, 'missing')
    const l = `license:${'e'.repeat(40)}`, b = wt.mod.ban({ id: null, name: 'test', origin: 'system' }, { identifiers: [l], reason: 'Real ban', durationSeconds: 7200 } as any)
    const engine = () => (wt.db.get('SELECT engine_ban_id FROM bans WHERE id=?', b.id) as any).engine_ban_id; await until(() => engine() > 0, 8000); wt.mod.revoke({ id: null, name: 'test', origin: 'system' }, b.id, 'done'); await until(() => engine() === null, 8000); assert.deepEqual(errors(text()), [])
    assert.ok(existsSync(join(f.dir, 'resources', '[watchtower]', 'watchtower', 'nui', 'index.html')))
  } finally { if (wt.server.pid) await wt.server.stop(); await wt.close(); t.clean() }
})
for (const [name, port, tls] of [['started by another program', 30194, undefined], ['with HTTPS on', 30196, { key: join(import.meta.dirname, 'tls-for-tests-only', 'key.pem'), cert: join(import.meta.dirname, 'tls-for-tests-only', 'cert.pem') }]] as const)
  test(`${name}: connects with the secrets file`, { skip, timeout: 60_000 }, async () => {
    const { t, wt, f } = await build(port, false, tls); let out = ''; const c = spawn(f.exe, ['--dossier', f.dir], { cwd: dirname(f.exe), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }); for (const s of [c.stdout, c.stderr]) s.setEncoding('utf8').on('data', (d) => (out += d))
    try { await until(() => wt.bridge.up, 15_000).catch(() => { throw new Error(out.split('\n').slice(-40).join('\n')) }); await until(() => Object.keys(wt.bridge.caps).length, 12_000); assert.deepEqual(errors(out.split('\n')), []); assert.ok(!out.includes(wt.bridgeToken), 'the token is not printed') }
    finally { c.stdin.write('quit\n'); await new Promise((r) => { c.once('exit', r); setTimeout(() => { c.kill(); setTimeout(r, 500) }, 8000).unref() }); await wt.close(); t.clean() }
  })
test('another script writes logs, with the export and with import.lua', { skip, timeout: 60_000 }, async () => {
  const { t, wt, f } = await build(30197, true)
  try {
    const d = join(f.dir, 'resources', '[local]', 'logtest'), p = join(f.dir, 'server.cfg'); mkdirSync(d, { recursive: true })
    writeFileSync(join(d, 'fxmanifest.lua'), "fx_version 'cerulean'\ngame 'gta6'\nlua54 'yes'\nserver_scripts { '@watchtower/import.lua', 'main.lua' }\n")
    writeFileSync(join(d, 'main.lua'), "exports.watchtower:Log(0, 'money.add', 'by the export', { amount = 5, citizenId = 'ABC' })\nLogger.log(0, 'job.set', 'by the import')\n")
    writeFileSync(p, readFileSync(p, 'utf8') + '\nensure logtest\n'); await wt.server.start(); const text = () => wt.server.lines.map((l) => l.text)
    const rows = () => wt.logs.searchPlayer().rows as any[]; await until(() => rows().length === 2, 20_000).catch(() => { throw new Error(text().slice(-40).join('\n')) })
    const by = (m: string) => rows().find((r) => r.message === m); assert.equal(by('by the export').resource, 'logtest'); assert.equal(by('by the export').citizen_id, 'ABC'); assert.equal(by('by the import').resource, 'logtest'); assert.deepEqual(errors(text()), []); assert.ok(text().some((l) => /by marksmanx/.test(l)))
  } finally { if (wt.server.pid) await wt.server.stop(); await wt.close(); t.clean() }
})
