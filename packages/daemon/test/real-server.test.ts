// Watchtower by marksmanx
// Runs the real 6m-serveur.exe from the launcher's newest package, in a temp folder on its own port.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { createApp } from '../src/app.ts'
import { builtinRecipes, deploy, findPackage } from '../src/recipes.ts'
import { temp, until } from './helpers.ts'

const pkg = process.platform === 'win32' ? findPackage([]) : null, skip = pkg ? false : 'no ZexM server package on this PC'
const prepare = async (root: string, port: number) => {
  const f = await deploy(builtinRecipes().find((r) => r.id === 'vanilla')!, join(root, 'server'), { name: 'Watchtower test' }, [dirname(pkg!)], () => {})
  const p = join(f.dir, 'server.cfg'); writeFileSync(p, readFileSync(p, 'utf8').replaceAll(':30120', `:${port}`)); return f
}
const gone = (pid: number) => { try { process.kill(pid, 0); return false } catch { return true } }

test('vanilla recipe, start, commands, clean stop, crash restart', { skip }, async () => {
  const t = temp(), wt = await createApp({ dataDir: join(t.dir, 'data'), host: '127.0.0.1', port: 0 }); await wt.listen()
  try {
    const f = await prepare(t.dir, 30191); assert.ok(!existsSync(join(f.dir, 'resources', '[zex]'))); wt.settings.patch({ server: { ...f, startDatabase: false } })
    await wt.server.start(); assert.equal(wt.server.state, 'running'); await assert.rejects(wt.server.start(), /already on/); wt.server.type('resources'); await until(() => wt.server.lines.some((l) => /started\s+chat/.test(l.text)), 8000)
    const pid = wt.server.pid!; await wt.server.stop(); assert.equal(wt.server.state, 'stopped'); assert.ok(gone(pid)); assert.ok(wt.server.lines.some((l) => /serveur prêt/.test(l.text)), 'accents survive')
    await wt.server.start(); const first = wt.server.pid!; process.kill(first); await until(() => (wt.server.state as string) === 'crashed', 4000); await until(() => wt.server.state === 'running' && wt.server.pid !== first, 15_000); assert.ok(wt.logs.search({ category: 'server' }).some((r) => r.event === 'server.crash')); await wt.server.stop()
  } finally { if (wt.server.pid) process.kill(wt.server.pid); await wt.close(); t.clean() }
})
test('the game server survives Watchtower, which finds it again; the port is protected', { skip }, async () => {
  const t = temp(), o = { dataDir: join(t.dir, 'data'), host: '127.0.0.1', port: 0 }; let wt = await createApp(o); await wt.listen(); let pid = 0
  try {
    const f = await prepare(t.dir, 30192); wt.settings.patch({ server: { ...f, startDatabase: false } }); await wt.server.start(); pid = wt.server.pid!; await wt.close()
    assert.ok(!gone(pid)); wt = await createApp(o); await wt.listen(); assert.equal(wt.server.state, 'running'); assert.equal(wt.server.pid, pid); assert.equal(wt.server.canType, false); assert.throws(() => wt.server.type('x'), /Restart the server/)
    await until(() => (wt.server.latest?.memory ?? 0) > 1, 8000)   // the PC is measured even before the server is found again
    const other = temp(), w2 = await createApp({ ...o, dataDir: join(other.dir, 'data') }); await w2.listen(); w2.settings.patch({ server: { ...f, startDatabase: false } }); await assert.rejects(w2.server.start(), /already in use/); await w2.close(); other.clean()
    await wt.server.stop(); assert.ok(gone(pid))
  } finally { if (pid && !gone(pid)) process.kill(pid); await wt.close(); t.clean() }
})
