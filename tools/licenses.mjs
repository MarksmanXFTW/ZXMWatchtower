// Watchtower by marksmanx
// Writes THIRD-PARTY-LICENSES.txt: the licenses of the packages that Watchtower installs, or that are inside its built pages.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
process.chdir(join(import.meta.dirname, '..'))
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages, inPages = /^node_modules\/(@fontsource-variable\/|tailwindcss$)/, seen = new Set(), out = [], none = []
for (const [path, p] of Object.entries(lock).sort(([a], [b]) => (a < b ? -1 : 1))) {
  if (!path.includes('node_modules/') || p.link || (p.dev && !inPages.test(path)) || !existsSync(path)) continue
  const j = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8')), id = `${j.name} ${j.version}`; if (seen.has(id)) continue; seen.add(id)
  const files = readdirSync(path).filter((f) => /^(licen[cs]e|copying|notice)/i.test(f)), who = typeof j.author === 'string' ? j.author : j.author?.name
  if (!files.length) none.push(id)
  out.push(`${'='.repeat(80)}\n${id}\nLicense: ${j.license ?? 'see below'}${who ? `\nAuthor: ${who.replace(/\s*<[^>]*>/, '')}` : ''}\n\n${files.map((f) => readFileSync(join(path, f), 'utf8').replaceAll('\r\n', '\n').trim()).join('\n\n') || '(The package has no license file. Its license is the one named above.)'}\n`)
}
writeFileSync('THIRD-PARTY-LICENSES.txt', `Watchtower uses the packages below. Each belongs to its authors, under its own license.\n\n${out.join('\n')}`)
console.log(`${out.length} packages. Without a license file: ${none.join(', ') || 'none'}`)
