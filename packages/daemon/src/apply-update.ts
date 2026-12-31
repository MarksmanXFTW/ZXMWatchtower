// Watchtower by marksmanx
// Started by start.cmd after Watchtower closed for an update: puts .update/new in place. If a step fails, everything goes back.
// Only names that the new version brings are replaced. The data folder is never touched.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..'), base = join(root, '.update'), fresh = join(base, 'new'), old = join(base, 'old')
/** Windows can hold a file for a moment, such as an antivirus reading it. */
const move = (from: string, to: string) => { for (let i = 0; ; i++) try { renameSync(from, to); return } catch (e) { if (i >= 20) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250) } }
/** npm links the packages with full paths, which still name the folder they came from. */
const relink = () => {
  const scope = join(root, 'node_modules', '@watchtower'); if (!existsSync(join(root, 'node_modules'))) return
  mkdirSync(scope, { recursive: true })
  for (const p of readdirSync(join(root, 'packages'))) { rmSync(join(scope, p), { recursive: true, force: true }); symlinkSync(join(root, 'packages', p), join(scope, p), 'junction') }
}
if (!existsSync(join(base, 'ready.json'))) { rmSync(base, { recursive: true, force: true }); process.exit(0) }
const { from, to } = JSON.parse(readFileSync(join(base, 'ready.json'), 'utf8')), undo: (() => void)[] = []
try {
  mkdirSync(old, { recursive: true })
  for (const n of readdirSync(fresh)) {
    if (n === 'data') continue
    const at = join(root, n)
    if (existsSync(at)) { move(at, join(old, n)); undo.push(() => move(join(old, n), at)) }
    move(join(fresh, n), at); undo.push(() => move(at, join(fresh, n)))
  }
  relink(); console.log(`\n  Watchtower was updated from ${from} to ${to}.`)
} catch (e: any) {
  for (const f of undo.reverse()) f()
  relink(); console.error(`\n  The update to ${to} could not be put in place: ${e.message}\n  Version ${from} starts again.`)
}
rmSync(base, { recursive: true, force: true })
