// Watchtower by marksmanx
// node tools/release.mjs            makes release/watchtower.zip from the built project
// node tools/release.mjs 0.2.0      writes a new version number everywhere it is shown
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { zipSync } from 'fflate'
process.chdir(join(import.meta.dirname, '..'))
const next = process.argv[2], now = JSON.parse(readFileSync('package.json', 'utf8')).version
if (next) {
  if (!/^\d+\.\d+\.\d+$/.test(next)) throw new Error('Use a version such as 0.2.0.')
  const set = (f, a, b) => { const t = readFileSync(f, 'utf8'); if (!t.includes(a)) throw new Error(`${f} does not show ${now}.`); writeFileSync(f, t.replace(a, b)) }
  set('package.json', `"version": "${now}"`, `"version": "${next}"`); set('resource/watchtower/fxmanifest.lua', `version '${now}'`, `version '${next}'`)
  set('resource/watchtower/shared/rules.lua', `version = '${now}'`, `version = '${next}'`); set('README.md', `Version ${now}`, `Version ${next}`)
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')); lock.version = lock.packages[''].version = next; writeFileSync('package-lock.json', `${JSON.stringify(lock, null, 2)}\n`)
  console.log(`${now} -> ${next}. Now write what changed in CHANGELOG.md, commit and push.`)
} else {
  const files = {}, add = (p) => { if (statSync(p).isDirectory()) { for (const f of readdirSync(p)) if (!/^(node_modules|test|\.impeccable)$/.test(f)) add(`${p}/${f}`) } else files[p] = readFileSync(p) }
  for (const p of ['packages', 'resource', 'recipes', 'docs', 'tools', 'README.md', 'CHANGELOG.md', 'CREDITS.md', 'LICENSE', 'THIRD-PARTY-LICENSES.txt', 'package.json', 'package-lock.json', 'tsconfig.json', 'tsconfig.web.json', 'start.cmd']) add(p)
  for (const p of ['packages/web/dist/index.html', 'resource/watchtower/nui/index.html']) if (!files[p]) throw new Error(`${p} is missing: run npm run build first.`)
  rmSync('release', { recursive: true, force: true }); mkdirSync('release'); writeFileSync('release/watchtower.zip', zipSync(files, { level: 9 }))
  console.log(`release/watchtower.zip: version ${now}, ${Object.keys(files).length} files, ${(statSync('release/watchtower.zip').size / 1048576).toFixed(1)} MB`)
}
