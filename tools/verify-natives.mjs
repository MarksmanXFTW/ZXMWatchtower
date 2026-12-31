// Watchtower by marksmanx
// Checks every engine function of the resource against the ZexM docs: node tools/verify-natives.mjs <llms-full.txt>
// Get the file at https://getzexm.com/docs/llms-full.txt
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
const docs = new Map()
for (const l of readFileSync(process.argv[2], 'utf8').split(/\r?\n/)) { const m = /^([\w.]+)\(.*?\[(client|server|client, server|server, client|shared|both|[^\]]*?)[;\]]/.exec(l); if (m) docs.set(m[1], [...(docs.get(m[1]) ?? []), m[2]]) }
const LUA = new Set('assert error ipairs next pairs pcall print select setmetatable tonumber tostring type vector3 require'.split(' '))
const root = join(import.meta.dirname, '..', 'resource', 'watchtower'); let bad = 0; const seen = new Map()
for (const f of readdirSync(root, { recursive: true }).map(String).filter((f) => /^(server|client|shared).*\.lua$/.test(f))) {
  const raw = readFileSync(join(root, f), 'utf8').replace(/--.*$/gm, ''), side = f.startsWith('client') ? 'client' : 'server', names = new Set()
  for (const m of raw.matchAll(/call\('([\w.]+)'|fn = '([\w.]+)'|toggle\([^)]*?'(SixM\.\w+)'/g)) names.add(m[1] ?? m[2] ?? m[3])
  const src = raw.replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
  for (const m of src.matchAll(/(?<![\w.:])(SixM\.\w+|[A-Z]\w+)\s*\(/g)) names.add(m[1])
  const own = new Set([...src.matchAll(/function\s+([\w.]+)/g)].map((m) => m[1]))
  for (const n of names) { if (own.has(n) || LUA.has(n)) continue; seen.set(`${side} ${n}`, docs.get(n)); const d = docs.get(n); if (!d) { bad++; console.log(`NOT IN THE DOCS  ${f}: ${n}`) } else if (!d.some((x) => x.includes(side) || !/client|server/.test(x))) { bad++; console.log(`WRONG SIDE  ${f}: ${n} [${d}]`) } }
}
console.log(`${seen.size} functions checked, ${bad} problems.`); process.exitCode = bad ? 1 : 0
