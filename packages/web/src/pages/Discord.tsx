// Watchtower by marksmanx
import { useEffect, useState } from 'react'
import { PaperPlaneTilt, Trash } from '@phosphor-icons/react'
import { api, useApi } from '../lib.ts'
import { Badge, Button, Field, IconButton, Loaded, Notice, Page, Panel, Switch, toast } from '../ui.tsx'

export function Discord() {
  const q = useApi('/discord'), state = q.data?.bot.state
  useEffect(() => { if (state !== 'connecting') return; const t = setInterval(q.reload, 2000); return () => clearInterval(t) }, [state])
  return <Page title="Discord"><Loaded q={q}>{(d) => <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
    <Panel title="Log channels" flush><p className="px-4 py-3 text-soft">Each kind of event can go to its own channel. In Discord, open the channel settings, then Integrations, Webhooks, and copy the address. Addresses are stored encrypted.</p><ul className="divide-y divide-line pb-2">{d.webhooks.map((w: any) => <Hook key={w.category} w={w} reload={q.reload} />)}</ul></Panel>
    <Bot d={d} reload={q.reload} />
  </div>}</Loaded></Page>
}
function Hook({ w, reload }: { w: any; reload: () => void }) {
  const [url, set] = useState(''), [edit, setEdit] = useState(false), save = (b: object) => api('PUT', `/discord/webhooks/${w.category}`, b).then(() => { set(''); setEdit(false); reload() })
  return <li className="px-4 py-3.5"><div className="flex flex-wrap items-center gap-3"><span className="min-w-44 flex-1 font-medium">{w.label}</span>{w.configured && !edit ? <><Badge tone={w.enabled ? 'ok' : 'none'}>{w.enabled ? `On, ${w.hint}` : 'Off'}</Badge>{w.queued > 0 && <Badge tone="warn">{w.queued} waiting</Badge>}<Button small tone="ghost" onClick={() => save({ enabled: !w.enabled })}>{w.enabled ? 'Turn off' : 'Turn on'}</Button><Button small tone="ghost" onClick={() => setEdit(true)}>Change</Button><IconButton icon={PaperPlaneTilt} label={`Send a test to ${w.label}`} onClick={() => api('POST', `/discord/webhooks/${w.category}/test`).then(() => toast('Test sent. Look in the channel.'))} /><IconButton icon={Trash} label={`Remove ${w.label}`} danger onClick={() => save({ url: null })} /></>
    : <form className="flex flex-1 basis-80 gap-2" onSubmit={(e) => { e.preventDefault(); save({ url }).catch((x) => toast(x.message, 'bad')) }}><input aria-label={`Webhook address for ${w.label}`} type="password" autoComplete="off" className="field h-9 text-sm" placeholder="https://discord.com/api/webhooks/…" value={url} onChange={(e) => set(e.target.value)} />{edit && <Button small tone="ghost" onClick={() => setEdit(false)}>Cancel</Button>}<Button small type="submit" disabled={!url.trim()}>Save</Button></form>}</div>{w.lastError && <p className="mt-2 text-sm text-bad">{w.lastError}</p>}</li>
}
function Bot({ d, reload }: { d: any; reload: () => void }) {
  const [s, set] = useState(d.settings), [token, setToken] = useState(''), up = (k: string, v: any) => set({ ...s, [k]: v }), st = { off: ['none', 'Off'], connecting: ['info', 'Connecting'], online: ['ok', 'Online'], error: ['bad', 'Problem'] }[d.bot.state as 'off'] as any
  const digits = (k: string, l: string, help: string) => <Field label={l} help={help}>{(x) => <input {...x} inputMode="numeric" className="field font-mono" value={s[k]} onChange={(e) => up(k, e.target.value.replace(/\D/g, ''))} />}</Field>
  return <Panel title="Bot" actions={<Badge tone={st[0]}>{st[1]}</Badge>}><div className="space-y-5">
    <p className="text-soft">Optional. It posts a live status message and answers /status, /player, /whitelist, /ban and /link. Staff commands work for admins whose Discord ID is on their account.</p>{d.bot.error && <Notice tone="bad">{d.bot.error}</Notice>}
    <Switch label="Use the bot" on={s.botEnabled} onChange={(v) => up('botEnabled', v)} />
    <Field label="Bot token" help={d.bot.hasToken ? 'A token is saved. Type a new one to replace it.' : 'From the Discord developer portal, on the page of your application.'}>{(x) => <input {...x} type="password" autoComplete="off" className="field" value={token} onChange={(e) => setToken(e.target.value)} placeholder={d.bot.hasToken ? '••••••••' : ''} />}</Field>
    {digits('guildId', 'Discord server ID', 'Turn on developer mode in Discord, then right-click your server and copy its ID.')}{digits('roleId', 'Whitelist role ID', 'Empty: every member can join in Discord whitelist mode.')}{digits('statusChannelId', 'Status channel ID', 'Empty: no status message.')}
    <div className="flex justify-end"><Button tone="primary" arrow onClick={async () => { await api('PUT', '/discord/bot', { settings: s, ...(token.trim() ? { token: token.trim() } : {}) }); setToken(''); toast('Saved.'); reload() }}>Save</Button></div></div></Panel>
}
