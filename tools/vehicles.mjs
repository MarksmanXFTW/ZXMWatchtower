// Watchtower by marksmanx
// Builds the vehicle list of the in-game menu from the ZexM documentation: node tools/vehicles.mjs <vehicles.txt>
// Get the file at https://getzexm.com/docs/llms/vehicles.txt
import { readFileSync, writeFileSync } from 'node:fs'
const out = []
for (const l of readFileSync(process.argv[2], 'utf8').split(/\r?\n/)) {
  const c = /^### (.+)/.exec(l), v = /^(\w+) \| (.+) \[([01])\]$/.exec(l)
  if (c) out.push({ name: c[1], models: [] }); else if (v) out.at(-1).models.push([v[1], v[2], Number(v[3])])
}
writeFileSync(new URL('../packages/nui/src/vehicles.json', import.meta.url), JSON.stringify(out))
console.log(out.map((c) => `${c.name}: ${c.models.length}`).join('\n'), '\nTotal', out.reduce((n, c) => n + c.models.length, 0))
