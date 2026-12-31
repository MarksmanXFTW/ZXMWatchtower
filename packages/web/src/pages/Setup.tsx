// Watchtower by marksmanx
import { useEffect, useState } from 'react'
import { ArrowLeft, Check, FolderOpen, HardDrives, Link as LinkIcon, type Icon } from '@phosphor-icons/react'
import { api, go, useApi, useQuery, useStatus } from '../lib.ts'
import { Button, Field, Loaded, Logo, Notice, Panel, Switch, cx, toast } from '../ui.tsx'
import { Diff } from './Config.tsx'

export function Setup() {
  const s = useStatus(), [step, setStep] = useQuery('step', 'server')
  return <main className="mx-auto max-w-3xl px-4 py-8"><div className="mb-6 flex items-center gap-3"><Logo /><span className="font-semibold">Watchtower</span>{s?.configured && <Button small tone="ghost" className="ml-auto" icon={ArrowLeft} onClick={() => go('/')}>Back to the panel</Button>}</div>
    {step === 'install' ? <Install /> : <Choose next={() => setStep('install')} />}</main>
}
function Choose({ next }: { next: () => void }) {
  const q = useApi('/setup'), [how, setHow] = useState<string | null>(null), [path, setPath] = useState('')
  const use = async (p: string) => { await api('POST', '/setup/existing', { path: p }); next() }
  return <div className="space-y-4"><header><h1 className="title text-2xl">Choose a server</h1><p className="mt-1 text-soft">Nothing in it changes until you approve it on the next page.</p></header>
    <Loaded q={q}>{(d) => <>
      {d.servers.length > 0 && <Panel title="Found on this PC" flush><ul className="divide-y divide-line pb-2">{d.servers.map((v: any) => <li key={v.path} className="flex items-center gap-4 px-4 py-3"><HardDrives size={24} className="text-ink" /><div className="min-w-0 flex-1"><p className="font-semibold">{v.name}</p><p className="truncate font-mono text-[0.8rem] text-faint">{v.path}</p></div><Button tone="primary" arrow onClick={() => use(v.path)}>Use this</Button></li>)}</ul></Panel>}
      <Panel title="Another folder"><form className="flex gap-2" onSubmit={(e) => e.preventDefault()}><input aria-label="Server folder" className="field font-mono text-sm" placeholder="C:\…\my-server, the folder with 6m-serveur.exe" value={path} onChange={(e) => setPath(e.target.value)} /><Button icon={FolderOpen} disabled={!path.trim()} onClick={() => use(path)}>Use</Button></form></Panel>
      <Panel title="Make a new server" flush><ul className="divide-y divide-line pb-2">{d.recipes.map((r: any) => <Pick key={r.id} title={r.name} text={r.description} on={how === r.id} pick={() => setHow(how === r.id ? null : r.id)}><Deploy recipe={{ ...r, builtin: r.id }} base={d.suggested} pkg={d.package} next={next} /></Pick>)}<Pick title="Your own recipe" text="A YAML or JSON recipe, from a web address or pasted." icon={LinkIcon} on={how === 'own'} pick={() => setHow(how === 'own' ? null : 'own')}><Own base={d.suggested} pkg={d.package} next={next} /></Pick></ul></Panel>
    </>}</Loaded></div>
}
function Pick({ title, text, on, pick, children, icon: I = HardDrives }: { title: string; text: string; on: boolean; pick: () => void; children: any; icon?: Icon }) { return <li><button type="button" aria-expanded={on} onClick={pick} className="flex w-full items-center gap-4 px-4 py-3 text-left hover:bg-raised/60"><I size={24} className={cx('shrink-0', on ? 'text-tint' : 'text-faint')} /><span><span className="block font-semibold">{title}</span><span className="text-soft">{text}</span></span></button>{on && <div className="px-4 pt-1 pb-4">{children}</div>}</li> }
function Own(p: { base: string; pkg: string | null; next: () => void }) {
  const [src, set] = useState(''), [r, setR] = useState<any>(null), url = /^https:\/\/\S+$/.test(src.trim())
  if (r) return <div className="space-y-4"><Notice tone="warn">Check the source. A recipe installs scripts that run on this PC. These are all of its steps:</Notice><p className="font-semibold">{r.name}{r.author && <span className="font-normal text-faint">, by {r.author}</span>}</p><Deploy recipe={r} {...p} /></div>
  return <div className="space-y-3"><textarea aria-label="Recipe" className="field min-h-28 font-mono text-sm" placeholder="https://… or the recipe itself" value={src} onChange={(e) => set(e.target.value)} /><div className="flex justify-end"><Button arrow disabled={!src.trim()} onClick={async () => setR(await api('POST', '/setup/recipe', url ? { url: src.trim() } : { text: src }))}>Read it</Button></div></div>
}
function Deploy({ recipe, base, pkg, next }: { recipe: any; base: string; pkg: string | null; next: () => void }) {
  const [folder, setFolder] = useState(`${base}\\my-server`), [vars, setVars] = useState<Record<string, string>>({ name: 'My ZexM server' }), [job, setJob] = useState<any>(null)
  useEffect(() => { if (job?.state !== 'running') return; const t = setInterval(async () => { const j = await api('GET', '/setup/job').catch(() => null); if (!j) return; setJob(j); if (j.state === 'done') { toast(j.text); next() } }, 500); return () => clearInterval(t) }, [job?.state])
  if (job?.state === 'running') return <div role="status" className="space-y-3"><div className="h-1.5 overflow-hidden rounded-[2px] bg-lift"><div className="h-full bg-accent transition-[width] duration-300" style={{ width: `${Math.max(4, (job.done / job.total) * 100)}%` }} /></div><p className="text-soft">{job.text}</p></div>
  return <form className="space-y-5" onSubmit={(e) => e.preventDefault()}>{job?.state === 'failed' && <Notice tone="bad">{job.text}</Notice>}{!pkg && <Notice tone="warn">No ZexM server package was found. Open the ZexM launcher once, on the Host page.</Notice>}
    {recipe.inputs.map((i: any) => <Field key={i.id} label={i.label} help={i.help}>{(x) => <input {...x} className="field" type={i.secret ? 'password' : 'text'} autoComplete="off" value={vars[i.id] ?? ''} onChange={(e) => setVars({ ...vars, [i.id]: e.target.value })} />}</Field>)}
    <Field label="Folder" help="It must be new or empty.">{(x) => <input {...x} className="field font-mono text-sm" value={folder} onChange={(e) => setFolder(e.target.value)} />}</Field>
    <details open={!recipe.builtin}><summary className="cursor-pointer text-sm text-soft hover:text-ink">What it does{pkg && `, with ${pkg}`}</summary><ol className="list-decimal space-y-1 pt-3 pl-6 text-sm break-words text-soft">{recipe.steps.map((s: string, i: number) => <li key={i}>{s}</li>)}</ol></details>
    <div className="flex justify-end"><Button tone="primary" arrow disabled={recipe.inputs.some((i: any) => i.required && !vars[i.id]?.trim())} onClick={async () => { await api('POST', '/setup/deploy', { ...(recipe.builtin ? { builtin: recipe.builtin } : { text: recipe.text }), folder, vars: Object.fromEntries(recipe.inputs.map((i: any) => [i.id, vars[i.id] ?? ''])) }); setJob({ state: 'running', done: 0, total: 1, text: 'Starting' }) }}>Build this server</Button></div></form>
}
function Install() {
  const q = useApi('/setup/plan'), s = useStatus(), [res, setRes] = useState(true), [files, setFiles] = useState<string[] | null>(null), [done, setDone] = useState(false)
  return <div className="space-y-4"><header><h1 className="title text-2xl">Connect the game</h1><p className="mt-1 text-soft">Watchtower needs one resource in your server, and a few settings that turn on the functions behind its in-game tools.</p></header>
    <Loaded q={q}>{(d) => { const chosen = files ?? d.files.map((f: any) => f.name), nothing = !d.files.length && d.resource; return <>
      {done ? <Notice tone="ok" action={<Button small tone="primary" arrow onClick={() => go('/')}>Open the panel</Button>}>Done.{s?.state === 'running' && ' Restart the server so it takes effect.'}</Notice> : nothing && <Notice tone="ok" action={<Button small tone="primary" arrow onClick={() => go('/')}>Open the panel</Button>}>Everything is in place.</Notice>}
      <Panel title="Resource">{d.available ? <Switch label={d.resource ? 'Install it again' : 'Install the watchtower resource'} help={d.resource ? 'It is installed. Do this after updating Watchtower.' : 'Copied to resources\\[watchtower]\\watchtower.'} on={res} onChange={setRes} /> : <Notice tone="bad">The resource is missing from this copy of Watchtower.</Notice>}</Panel>
      {d.files.map((f: any) => <Panel key={f.name} title={f.name}><Switch label="Apply these changes" help={f.name === 'config.cfg' ? 'A backup of the file is made first.' : 'Starts the resource with your server.'} on={chosen.includes(f.name)} onChange={(v) => setFiles(v ? [...chosen, f.name] : chosen.filter((n: string) => n !== f.name))} /><div className="mt-3"><Diff lines={f.diff} /></div>{f.name === 'config.cfg' && <ul className="mt-4 space-y-1 text-sm text-soft">{d.settings.map((x: any) => <li key={x.name} className="flex gap-3"><Check size={16} weight="bold" className="mt-0.5 shrink-0 text-ok" /><span><code className="font-mono text-[0.8rem] text-ink">{x.name}</code>: {x.why}</span></li>)}</ul>}</Panel>)}
      {!done && <div className={cx('flex justify-end gap-2')}><Button tone="ghost" onClick={() => go('/')}>Later</Button><Button tone="primary" arrow disabled={(!res || !d.available) && !chosen.length} onClick={async () => { await api('POST', '/setup/install', { resource: res && d.available, files: chosen }); setDone(true); void q.reload() }}>Apply</Button></div>}
    </> }}</Loaded></div>
}
