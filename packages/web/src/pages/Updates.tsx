// Watchtower by marksmanx
import { useEffect } from 'react'
import { ArrowsClockwise, DownloadSimple } from '@phosphor-icons/react'
import type { UpdateStatus } from '@watchtower/protocol'
import { api, getMe, go, useApi, usePath, when } from '../lib.ts'
import { Button, Loaded, Notice, Panel, toast } from '../ui.tsx'
import { Row, Toggle } from './Settings.tsx'

const STEP: Partial<Record<UpdateStatus['step'], string>> = { download: 'Downloading the new version', prepare: 'Getting its parts and testing it on a copy of your data', restart: 'Restarting Watchtower. This page comes back by itself' }

/** At the top of every page, for the master admin only. */
export function UpdateNotice() {
  const master = getMe().isMaster, path = usePath(), q = useApi<UpdateStatus>(master ? '/updates' : null), d = q.data
  useEffect(() => { if (!master) return; const f = () => { if (!document.hidden) void q.reload() }, first = setTimeout(f, 15_000), t = setInterval(f, 10 * 60_000); return () => { clearTimeout(first); clearInterval(t) } }, [q.reload])
  if (!d || path.startsWith('/settings')) return null
  if (d.available) return <Notice action={<Button small onClick={() => go('/settings?tab=updates')}>See the update</Button>}>Watchtower {d.latest} is available. You have {d.current}.</Notice>
  return d.resource ? <Notice tone="warn">The game server still runs version {d.resource} of the Watchtower resource. Restart the server to load {d.current}.</Notice> : null
}

export function Updates() {
  const q = useApi<UpdateStatus>('/updates'), s = useApi('/settings'), busy = !!q.data && !!STEP[q.data.step]
  useEffect(() => {   // follow the steps, then load the pages of the new version
    if (!busy) return; const from = q.data!.current
    const t = setInterval(async () => { try { const d = await api<UpdateStatus>('GET', '/updates'); if (d.current !== from) location.reload(); else q.set(d) } catch { /* it is restarting */ } }, 1500)
    return () => clearInterval(t)
  }, [busy])
  const act = (path: string) => api<UpdateStatus>('POST', path).then((d) => q.set(d))
  return <Loaded q={q}>{(d) => <div className="space-y-4">
    {busy && <Notice>{STEP[d.step]}…</Notice>}
    {d.error && !busy && <Notice tone="bad">{d.error}</Notice>}
    {!d.repo && <Notice tone="warn">This copy does not know its GitHub page, so it cannot look for updates.</Notice>}
    <Panel flush title="Version" actions={<Button small icon={ArrowsClockwise} disabled={!d.repo || busy} onClick={async () => { await act('/updates/check'); toast('Checked.') }}>Check now</Button>}>
      <Row label="You have"><span className="sm:text-right">{d.current}</span></Row>
      <Row label="Newest version" help={d.checkedAt ? `Checked ${when(d.checkedAt)}.` : 'Not checked yet.'}><span className="sm:text-right">{d.available ? d.latest : d.latest ? 'You have it' : d.checkedAt ? 'No release yet' : 'Unknown'}</span></Row>
      {s.data && <Toggle label="Look for updates" help="Asks GitHub every 6 hours. Nothing about your server is sent, and nothing is installed without you." on={s.data.updates.check} set={(v) => void api('PATCH', '/settings', { updates: { check: v } }).then((x) => { s.set(x); toast('Saved.') }, (e) => toast(e.message, 'bad'))} />}
    </Panel>
    {d.available && <Panel title={`What is new in ${d.latest}`} actions={<a className="text-sm text-soft underline hover:text-ink" href={d.url} target="_blank" rel="noreferrer">Open on GitHub</a>}>
      <p className="max-h-80 overflow-auto whitespace-pre-wrap break-words text-soft">{d.notes || 'This release has no notes.'}</p>
      <p className="mt-4 text-sm text-soft">Your data and settings are kept. Watchtower closes for a few seconds; the game server keeps running. Restart the game server afterwards to load the new resource and to get the console back.</p>
      <div className="mt-4 flex flex-wrap items-center gap-3"><Button tone="primary" icon={DownloadSimple} busy={busy} why={d.blocked ?? undefined} onClick={() => act('/updates/install')}>Update now</Button>{d.blocked && <span className="text-sm text-soft">{d.blocked}</span>}</div>
    </Panel>}
  </div>}</Loaded>
}
