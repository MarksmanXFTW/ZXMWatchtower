// Watchtower by marksmanx
import { useId, useState, type ReactNode } from 'react'
import { Updates } from './Updates.tsx'
import { api, can, getMe, useApi, useQuery, useStatus } from '../lib.ts'
import { Button, CopyButton, Link, Loaded, Page, Panel, Tabs, toast } from '../ui.tsx'

type Tab = 'server' | 'moderation' | 'data' | 'updates' | 'account'
export function Settings() {
  const all = can('settings.manage'), [q, setTab] = useQuery('tab', all ? 'server' : 'account'), tab = (all && ['server', 'moderation', 'data'].includes(q) || getMe().isMaster && q === 'updates' ? q : 'account') as Tab
  return <div className="mx-auto w-full max-w-3xl"><Page title="Settings">
    {all && <Tabs<Tab> label="Settings" value={tab} onChange={setTab} items={[['server', 'Server'], ['moderation', 'Moderation'], ['data', 'Logs and backups'], ...(getMe().isMaster ? [['updates', 'Updates'] as [Tab, string]] : []), ['account', 'Account and security']]} />}
    {tab === 'account' ? <Account /> : tab === 'updates' ? <Updates /> : <Main tab={tab} />}
  </Page></div>
}
function Main({ tab }: { tab: Tab }) {
  const q = useApi('/settings'), s = useStatus()
  const put = (g: string, k: string, v: unknown) => api('PATCH', '/settings', { [g]: { [k]: v } }).then((d) => { q.set(d); toast('Saved.') }, (e) => toast(e.message, 'bad'))
  return <Loaded q={q}>{(d) => { const off = !d.server.managed && 'Only when Watchtower starts the server.'; return <div className="space-y-4">
    {tab === 'server' && <><Panel flush title="Connection" actions={getMe().isMaster && <Link to="/setup" className="text-sm text-soft underline hover:text-ink">Change server</Link>}>
      <Row label="Server folder"><div className="flex min-w-0 items-center gap-1"><span className="min-w-0 flex-1 truncate font-mono text-sm text-soft" title={d.server.dir}>{d.server.dir || 'No server chosen'}</span><CopyButton text={d.server.dir ?? ''} label="Copy the folder" disabled={!d.server.dir} /></div></Row>
      <Text label="Address players connect to" help="Shown at the top of the panel, with a button to copy it. Empty: the address on this PC." value={d.server.address ?? ''} placeholder="play.example.com:30120" save={(v) => put('server', 'address', v)} />
    </Panel><Panel flush title="Starting and recovery">
      <Toggle label="Watchtower starts the server" help="Off: the ZexM launcher starts it. Players, bans and logs still work, but not start, stop, crash restarts or console commands." on={d.server.managed} why={s?.state === 'running' && s.managed && 'Stop the server to change this.'} set={(v) => put('server', 'managed', v)} />
      <Toggle label="Start the server with Watchtower" on={d.server.autoStart} why={off} set={(v) => put('server', 'autoStart', v)} />
      <Toggle label="Restart after a crash or freeze" help="It waits a little longer each time, and stops trying after 5 crashes in 10 minutes." on={d.server.autoRestart} why={off} set={(v) => put('server', 'autoRestart', v)} />
      <Toggle label="Start the ZexM database when it is needed" help="ZEX keeps characters in the MariaDB of the ZexM launcher, which only runs with the launcher." on={d.server.startDatabase} why={off} set={(v) => put('server', 'startDatabase', v)} />
    </Panel></>}
    {tab === 'moderation' && <><Panel flush title="Bans">
      <Text label="Appeal address" help="Shown to banned players." value={d.moderation.appealUrl} placeholder="https://discord.gg/…" save={(v) => put('moderation', 'appealUrl', v)} />
      <Toggle label="Copy bans to ZexM's own list" help="Bans then hold even without Watchtower's resource. Bans made with other tools are imported." on={d.moderation.mirrorBans} set={(v) => put('moderation', 'mirrorBans', v)} />
      <Toggle label="Refuse everyone when Watchtower is off" help="Off: known bans still hold. With a whitelist, only players who joined before get in." on={d.moderation.failClosed} set={(v) => put('moderation', 'failClosed', v)} />
    </Panel><Panel flush title="Warnings"><Text label="Seconds to hold to accept a warning" help="The warning covers the player's screen until then." type="number" value={String(d.moderation.warnHoldSeconds)} save={(v) => put('moderation', 'warnHoldSeconds', Number(v))} /></Panel></>}
    {tab === 'data' && <><Panel flush title="Journal"><Text label="Days to keep the journal" help="Player logs are kept as long. Staff actions are kept forever." type="number" value={String(d.logs.journalDays)} save={(v) => put('logs', 'journalDays', Number(v))} /></Panel>
    <Panel flush title="Backups" actions={can('backups.manage') && <Link to="/backups" className="text-sm text-soft underline hover:text-ink">See the backups</Link>}>
      <Toggle label="Daily backup" on={d.backups.daily} set={(v) => put('backups', 'daily', v)} />
      <Text label="Backup time" type="time" value={d.backups.time} save={(v) => put('backups', 'time', v)} />
      <Text label="Daily backups to keep" type="number" value={String(d.backups.keep)} save={(v) => put('backups', 'keep', Number(v))} />
    </Panel></>}
  </div> }}</Loaded>
}
export function Row({ label, help, id, kind, children }: { label: string; help?: ReactNode; id?: string; kind?: 'switch'; children: ReactNode }) {
  return <div className="set" data-kind={kind}><div>{id ? <label htmlFor={id} className="font-medium">{label}</label> : <span className="font-medium">{label}</span>}{help && <p id={id && `${id}h`}>{help}</p>}</div>{children}</div>
}
export function Toggle({ label, help, on, why, set }: { label: string; help?: string; on: boolean; why?: string | false; set: (v: boolean) => void }) {
  const id = useId(), text = [help, why].filter(Boolean).join(' ')
  return <Row label={label} help={text} id={id} kind="switch"><button id={id} type="button" role="switch" aria-checked={on} aria-label={label} aria-describedby={text ? `${id}h` : undefined} disabled={!!why} onClick={() => set(!on)} className="sw disabled:opacity-50" /></Row>
}
function Text({ label, help, value, save, type = 'text', placeholder }: { label: string; help?: string; value: string; save: (v: string) => void; type?: string; placeholder?: string }) {
  const [v, set] = useState(value), id = useId()
  return <Row label={label} help={help} id={id}><form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (v !== value) save(v) }}><input id={id} aria-describedby={help ? `${id}h` : undefined} type={type} className="field min-w-0" value={v} placeholder={placeholder} onChange={(e) => set(e.target.value)} />{v !== value && <Button type="submit" tone="primary">Save</Button>}</form></Row>
}
function Account() {
  const me = getMe(), [c, setC] = useState(''), [n, setN] = useState(''), a = useId(), b = useId()
  return <div className="space-y-4"><Panel flush title="Your account"><Row label="Username"><span className="sm:text-right">{me.username}</span></Row><Row label="Rights"><span className="sm:text-right">{me.isMaster ? 'Master admin, every permission' : `${me.permissions.length} permissions`}</span></Row><Row label="In-game menu" help="Opened by the ZexM license on your admin account."><span className="sm:text-right">{me.license ? 'Linked' : 'Not linked'}</span></Row></Panel>
    <Panel flush title="Password"><form onSubmit={(e) => e.preventDefault()}><input hidden readOnly autoComplete="username" value={me.username} />
      <Row label="Current password" id={a}><input id={a} type="password" autoComplete="current-password" className="field" value={c} onChange={(e) => setC(e.target.value)} /></Row>
      <Row label="New password" id={b} help="At least 10 characters. Your other devices are signed out."><input id={b} aria-describedby={`${b}h`} type="password" autoComplete="new-password" className="field" value={n} onChange={(e) => setN(e.target.value)} /></Row>
      <div className="flex justify-end border-t border-line px-4 py-3"><Button type="submit" tone="primary" disabled={!c || n.length < 10} onClick={async () => { await api('POST', '/password', { current: c, next: n }); setC(''); setN(''); toast('Password changed.') }}>Change password</Button></div></form></Panel></div>
}
