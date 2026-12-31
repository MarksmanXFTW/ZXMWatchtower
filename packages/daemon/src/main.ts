// Watchtower by marksmanx
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { VERSION, createApp } from './app.ts'
import { Db } from './db.ts'
import { EXIT_UPDATE } from './updates.ts'

const env = process.env, root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const [major] = process.versions.node.split('.').map(Number)
if (major! < 26) { console.error(`Watchtower needs Node.js 26 or newer. This is ${process.version}.`); process.exit(1) }
// An update tries the new version on a copy of the database before it is put in place.
if (process.argv.includes('--check')) { new Db(env.WT_CHECK_DB || ':memory:').close(); process.exit(0) }
try {
  const wt = await createApp({
    dataDir: env.WT_DATA ?? join(root, 'data'), host: env.WT_HOST ?? '127.0.0.1', port: Number(env.WT_PORT ?? 40125),
    tls: env.WT_TLS_CERT && env.WT_TLS_KEY ? { cert: env.WT_TLS_CERT, key: env.WT_TLS_KEY } : undefined, allowedHosts: env.WT_ALLOWED_HOSTS?.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean),
  })
  if (process.argv.includes('--reset-master')) {   // locked out: needs access to this PC
    wt.db.run('DELETE FROM sessions'); const m = wt.auth.list().find((a) => a.isMaster)
    if (m) { const { hashPassword, randomToken } = await import('./crypto.ts'); const p = randomToken().slice(0, 16); wt.db.run('UPDATE admins SET password_hash=?, must_change_pw=1 WHERE id=?', await hashPassword(p), m.id); console.log(`\n  Temporary password for ${m.username}: ${p}\n  You will choose a new one when you sign in.\n`) }
    await wt.close(); process.exit(0)
  }
  const url = await wt.listen()
  console.log(`\n  Watchtower ${VERSION} by marksmanx is running at ${url}`)
  if (wt.auth.needsSetup()) console.log(`\n  First start. Open the address above and enter this PIN: ${wt.auth.newPin()}\n  It works for 10 minutes. Restart Watchtower to get a new one.`)
  console.log('\n  Press Ctrl+C to close Watchtower. Your game server keeps running.\n')
  let closing = false
  const close = async (code = 0) => { if (closing) return; closing = true; setTimeout(() => process.exit(code), 4000).unref(); await wt.close(); process.exit(code) }
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(s, () => close())
  wt.updates.onReady = () => { console.log('  Restarting to finish the update...'); void close(EXIT_UPDATE) }
  process.on('unhandledRejection', (e) => console.error('Unexpected error:', e))
} catch (e: any) {
  console.error(e.code === 'EADDRINUSE' ? `\n  Port ${env.WT_PORT ?? 40125} is already in use. Watchtower may already be running.\n` : `\n  Watchtower could not start: ${e.message}\n`); process.exit(1)
}
