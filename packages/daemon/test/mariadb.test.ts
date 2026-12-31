// Watchtower by marksmanx
// Starts and stops the launcher's MariaDB program on a new, empty data folder. Never touches the real one.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { createApp } from '../src/app.ts'
import { builtinRecipes, deploy, findPackage } from '../src/recipes.ts'
import { portOpen } from '../src/server.ts'
import { temp } from './helpers.ts'

const pkg = process.platform === 'win32' ? findPackage([]) : null, real = pkg && join(dirname(dirname(pkg)), 'hebergement', 'donnees', 'mariadb')
test('the database starts first and stops cleanly', { skip: real && existsSync(real) ? false : 'no MariaDB on this PC' }, async () => {
  const t = temp(), base = join(t.dir, 'hebergement', 'donnees'), data = join(base, 'mariadb-donnees'); mkdirSync(base, { recursive: true }); symlinkSync(real!, join(base, 'mariadb'), 'junction')
  execFileSync(join(real!, 'bin', 'mariadb-install-db.exe'), [`--datadir=${data}`, '--port=33991'], { stdio: 'ignore', windowsHide: true })
  const wt = await createApp({ dataDir: join(t.dir, 'data'), host: '127.0.0.1', port: 0 }); await wt.listen()
  try {
    const f = await deploy(builtinRecipes().find((r) => r.id === 'zex')!, join(t.dir, 'server'), { name: 'DB test', database: 'mysql://root:x@127.0.0.1:33991/test' }, [dirname(pkg!)], () => {})
    const p = join(f.dir, 'server.cfg'), text = readFileSync(p, 'utf8'); assert.ok(text.indexOf('exec sixm-secrets.cfg') < text.indexOf('ensure chat')); writeFileSync(p, text.replaceAll(':30120', ':30193').replace(/^ensure zex/gm, '#$&'))
    wt.settings.patch({ server: f }); await wt.server.start(); assert.ok(await portOpen(33991), 'database is up'); await wt.server.stop(); assert.equal(await portOpen(33991), false, 'database is down')
    assert.match(readFileSync(join(t.dir, 'data', 'database-output.log'), 'utf8'), /Shutdown complete/)
  } finally { await wt.server.stop().catch(() => {}); await wt.close(); rmSync(join(base, 'mariadb')); t.clean() }
})
