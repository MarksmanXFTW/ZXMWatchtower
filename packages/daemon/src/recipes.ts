// Watchtower by marksmanx
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, parse as parsePath, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { unzipSync } from 'fflate'
import { parse } from 'yaml'
import { z } from 'zod'
import { bad } from './errors.ts'
import { withConvar } from './cfg.ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const rel = z.string().min(1).max(300).refine((p) => !isAbsolute(p) && !/^[a-z]:/i.test(p) && !p.split(/[\\/]/).includes('..') && !p.includes('\0'), 'Paths must stay inside the new server folder.')
export const RecipeSchema = z.object({
  name: z.string().min(1).max(80), description: z.string().max(500).default(''), author: z.string().max(80).default(''),
  inputs: z.array(z.object({ id: z.string().regex(/^[a-z_]{1,30}$/), label: z.string().max(100), help: z.string().max(300).default(''), secret: z.boolean().default(false), required: z.boolean().default(false) })).max(10).default([]),
  steps: z.array(z.discriminatedUnion('do', [
    z.object({ do: z.literal('sixm_package') }),
    z.object({ do: z.literal('download'), url: z.url({ protocol: /^https$/ }), sha256: z.string().regex(/^[a-f0-9]{64}$/i), to: rel, strip: z.number().int().min(0).max(5).default(0) }),
    z.object({ do: z.literal('remove'), path: rel }),
    z.object({ do: z.literal('write'), path: rel, text: z.string().max(200_000), unless_empty: z.string().optional() }),
    z.object({ do: z.literal('set'), file: z.enum(['server.cfg', 'config.cfg']), name: z.string().regex(/^[\w.]{1,80}$/), value: z.string().regex(/^[^\r\n"]{0,300}$/) }),
    z.object({ do: z.literal('comment_out'), file: z.enum(['server.cfg', 'config.cfg']), starts_with: z.string().min(1).max(200) }),
    z.object({ do: z.literal('insert_before'), file: z.enum(['server.cfg', 'config.cfg']), starts_with: z.string().min(1).max(200), text: z.string().max(5000), unless_empty: z.string().optional() }),
  ])).min(1).max(100),
}).strict()
export type Recipe = z.infer<typeof RecipeSchema>

export function parseRecipe(text: string): Recipe {
  let raw; try { raw = parse(text, { maxAliasCount: 20 }) } catch (e: any) { throw bad(`This recipe is not valid YAML or JSON: ${e.message.split('\n')[0]}`) }
  const r = RecipeSchema.safeParse(raw)
  if (!r.success) { const i = r.error.issues[0]!; throw bad(`Recipe problem at ${i.path.join('.') || 'the top'}: ${i.message}`) }
  return r.data
}
export const builtinRecipes = () => readdirSync(join(ROOT, 'recipes')).filter((f) => /\.(ya?ml|json)$/.test(f)).map((f) => ({ id: f.replace(/\.\w+$/, ''), ...parseRecipe(readFileSync(join(ROOT, 'recipes', f), 'utf8')) }))

export async function fetchCapped(url: string, max: number, ms: number) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms) }).catch(() => { throw bad('The address could not be reached.') })
  if (!r.ok || !r.body || !r.url.startsWith('https:')) throw bad(`The download failed (HTTP ${r.status}).`)
  const parts: Uint8Array[] = []; let n = 0
  for await (const c of r.body as any) { n += c.length; if (n > max) throw bad('The file is too large.'); parts.push(c) }
  return Buffer.concat(parts)
}
export async function recipeFromUrl(url: string) {
  if (!/^https:\/\//.test(url)) throw bad('Recipe addresses must start with https://')
  return parseRecipe((await fetchCapped(url, 512_000, 15_000)).toString('utf8'))
}

/** The newest server package the ZexM launcher has downloaded. */
export function findPackage(near: string[]): string | null {
  const roots = [...near.filter(Boolean), join(process.env.LOCALAPPDATA ?? '', 'Programs', 'SixM', 'SixM')]
  for (const start of roots) for (let d = resolve(start); ; d = dirname(d)) {
    const p = join(d, 'paquets')
    if (existsSync(p)) { const z = readdirSync(p).filter((f) => /^sixm-serveur-windows-[\d-]+\.zip$/.test(f)).sort().at(-1); if (z) return join(p, z) }
    if (d === parsePath(d).root) break
  }
  return null
}
export const describeStep = (s: Recipe['steps'][number]) => ({
  sixm_package: 'Unpack the ZexM server from the launcher', download: `Download ${(s as any).url} into ${(s as any).to}`, remove: `Leave out ${(s as any).path}`, write: `Write ${(s as any).path}`,
  set: `Set ${(s as any).name} to ${(s as any).value} in ${(s as any).file}`, comment_out: `Turn off "${(s as any).starts_with}" in ${(s as any).file}`, insert_before: `Add "${(s as any).text}" to ${(s as any).file}`,
})[s.do]

function unpack(zip: Uint8Array, to: string, strip: number) {
  let total = 0
  const files = unzipSync(zip, { filter: (f) => { total += f.originalSize; if (total > 2 ** 31) throw bad('The archive is too large.'); return !f.name.endsWith('/') } })
  for (const [name, data] of Object.entries(files)) {
    const parts = name.split(/[\\/]/).slice(strip); if (!parts.length) continue
    const out = resolve(to, ...parts), r = relative(to, out)
    if (r.startsWith('..') || isAbsolute(r)) throw bad('The archive tries to write outside its folder.')
    mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, data)
  }
}

/** Builds in a temporary folder beside the target, and moves it into place only when every step worked. */
export async function deploy(recipe: Recipe, target: string, vars: Record<string, string>, near: string[], progress: (done: number, total: number, text: string) => void) {
  target = resolve(target)
  if (!isAbsolute(target) || target === parsePath(target).root) throw bad('Choose a full folder path, such as C:\\ZexM\\my-server.')
  if (existsSync(target) && readdirSync(target).length) throw bad('This folder is not empty. Choose a new one.')
  for (const i of recipe.inputs) if (i.required && !vars[i.id]?.trim()) throw bad(`"${i.label}" is required.`)
  for (const v of Object.values(vars)) if (/[\r\n"]/.test(v)) throw bad('Values cannot contain quotes or line breaks.')
  const fill = (s: string) => s.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? '')
  const tmp = `${target}.wt-building`; rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true })
  const inside = (p: string) => join(tmp, 'serveur', p)
  try {
    let n = 0
    for (const s of recipe.steps) {
      progress(n++, recipe.steps.length, describeStep(s))
      await new Promise((r) => setImmediate(r))
      if (s.do === 'sixm_package') { const p = findPackage(near); if (!p) throw bad('No ZexM server package was found. Open the ZexM launcher once, on the Host page, so it downloads one.'); unpack(readFileSync(p), tmp, 1); if (!existsSync(join(tmp, '6m-serveur.exe'))) throw bad('The ZexM package does not contain 6m-serveur.exe.') }
      else if (s.do === 'download') { const b = await fetchCapped(s.url, 500 * 2 ** 20, 300_000); const got = createHash('sha256').update(b).digest('hex'); if (got !== s.sha256.toLowerCase()) throw bad('A download does not match the checksum in the recipe, so nothing was installed.'); unpack(b, join(tmp, s.to), s.strip) }
      else if (s.do === 'remove') rmSync(inside(s.path), { recursive: true, force: true })
      else if (s.do === 'write') { if (s.unless_empty && !vars[s.unless_empty]?.trim()) continue; const p = inside(s.path); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, fill(s.text)) }
      else {
        const p = inside(s.file), text = existsSync(p) ? readFileSync(p, 'utf8') : ''
        if (s.do === 'insert_before') { if (s.unless_empty && !vars[s.unless_empty]?.trim()) continue; const l = text.split('\n'), i = l.findIndex((x) => x.trimStart().startsWith(s.starts_with)); l.splice(i < 0 ? l.length : i, 0, fill(s.text)); writeFileSync(p, l.join('\n')); continue }
        writeFileSync(p, s.do === 'set' ? (s.name.startsWith('sv_') ? setPlain(text, s.name, fill(s.value)) : withConvar(text, s.name, `"${fill(s.value)}"`)) : text.split('\n').map((l) => (l.trimStart().startsWith(s.starts_with) ? `#${l}` : l)).join('\n'))
      }
    }
    if (existsSync(target)) rmSync(target, { recursive: true }); renameSync(tmp, target)
    progress(recipe.steps.length, recipe.steps.length, 'Done')
  } catch (e) { rmSync(tmp, { recursive: true, force: true }); throw e }
  return checkServer(target)
}
const setPlain = (text: string, name: string, value: string) => { const re = new RegExp(`^${name}\\s.*$`, 'm'), line = `${name} "${value}"`; return re.test(text) ? text.replace(re, () => line) : `${text.trimEnd()}\n${line}\n` }

/** Accepts the folder with 6m-serveur.exe, or the "serveur" folder inside it. */
export function checkServer(folder: string) {
  const f = resolve(folder.trim())
  for (const [exe, dir] of [[join(f, '6m-serveur.exe'), join(f, 'serveur')], [join(f, '6m-serveur.exe'), f], [join(dirname(f), '6m-serveur.exe'), f]] as const)
    if (existsSync(exe) && existsSync(join(dir, 'server.cfg'))) return { exe, dir }
  throw bad('No ZexM server was found there. Choose the folder that contains 6m-serveur.exe.')
}
/** Servers the launcher already knows. */
export function findServers(): { name: string; path: string }[] {
  const base = join(process.env.LOCALAPPDATA ?? '', 'Programs', 'SixM', 'SixM', 'serveurs')
  return existsSync(base) ? readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory() && existsSync(join(base, e.name, '6m-serveur.exe'))).map((e) => ({ name: e.name, path: join(base, e.name) })) : []
}
export const resourceSource = join(ROOT, 'resource', 'watchtower')
export function installResource(dir: string) {
  const to = join(dir, 'resources', '[watchtower]', 'watchtower'), old = `${to}.old`
  mkdirSync(dirname(to), { recursive: true }); rmSync(old, { recursive: true, force: true })
  if (existsSync(to)) renameSync(to, old)
  try { cpSync(resourceSource, to, { recursive: true }) } catch (e) { rmSync(to, { recursive: true, force: true }); if (existsSync(old)) renameSync(old, to); throw e }
  rmSync(old, { recursive: true, force: true })
}
