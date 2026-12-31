// Watchtower by marksmanx
import { useEffect, useState, type ReactNode } from 'react'
import { Archive, ArrowClockwise, CaretLineLeft, CaretLineRight, ClockCountdown, Copy as CopyIcon, DiscordLogo, FileCode, GearSix, Gavel, HardDrives, House, IdentificationBadge, List, ListMagnifyingGlass, MagnifyingGlass, Play, Power, PuzzlePiece, ShieldCheck, SignOut, Stop, Terminal, Users, Wrench, X, type Icon } from '@phosphor-icons/react'
import { UpdateNotice } from './pages/Updates.tsx'
import type { Permission, ResourceInfo } from '@watchtower/protocol'
import { ApiError, api, can, connect, disconnect, getMe, go, setCsrf, setMe, setSignedOut, store, useLive, usePath, useStatus, useTopic, type Me } from './lib.ts'
import { Button, Confirm, IconButton, Link, Logo, Notice, Toasts, toast } from './ui.tsx'
import { Kpis, STATE } from './Kpis.tsx'
import { Moderation } from './moderate.tsx'
import { Palette } from './Palette.tsx'
import { Claim, Login, NewPassword } from './pages/SignIn.tsx'
import { Setup } from './pages/Setup.tsx'
import { Dashboard } from './pages/Dashboard.tsx'
import { Console } from './pages/Console.tsx'
import { Dossier, Players } from './pages/Players.tsx'
import { Bans } from './pages/Bans.tsx'
import { Whitelist } from './pages/Whitelist.tsx'
import { Resources } from './pages/Resources.tsx'
import { Config } from './pages/Config.tsx'
import { Schedules } from './pages/Schedules.tsx'
import { Logs } from './pages/Logs.tsx'
import { Discord } from './pages/Discord.tsx'
import { Backups } from './pages/Backups.tsx'
import { Admins } from './pages/Admins.tsx'
import { Settings } from './pages/Settings.tsx'
import { Diagnostics } from './pages/Diagnostics.tsx'

export const NAV: { group: string; items: { to: string; label: string; icon: Icon; need?: Permission; page: () => ReactNode }[] }[] = [
  { group: 'Server', items: [
    { to: '/', label: 'Dashboard', icon: House, page: () => <Dashboard /> },
    { to: '/console', label: 'Console', icon: Terminal, need: 'console.view', page: () => <Console /> },
    { to: '/resources', label: 'Resources', icon: PuzzlePiece, need: 'resources.control', page: () => <Resources /> },
    { to: '/config', label: 'Config', icon: FileCode, need: 'config.view', page: () => <Config /> },
    { to: '/schedules', label: 'Restarts', icon: ClockCountdown, need: 'server.schedule', page: () => <Schedules /> },
  ] },
  { group: 'Community', items: [
    { to: '/players', label: 'Players', icon: Users, need: 'players.view', page: () => <Players /> },
    { to: '/bans', label: 'Bans', icon: Gavel, need: 'players.view', page: () => <Bans /> },
    { to: '/whitelist', label: 'Whitelist', icon: IdentificationBadge, need: 'whitelist.manage', page: () => <Whitelist /> },
    { to: '/logs', label: 'Logs', icon: ListMagnifyingGlass, need: 'logs.view', page: () => <Logs /> },
  ] },
  { group: 'Watchtower', items: [
    { to: '/discord', label: 'Discord', icon: DiscordLogo, need: 'logs.discord', page: () => <Discord /> },
    { to: '/backups', label: 'Backups', icon: Archive, need: 'backups.manage', page: () => <Backups /> },
    { to: '/diagnostics', label: 'Diagnostics', icon: HardDrives, need: 'server.control', page: () => <Diagnostics /> },
    { to: '/admins', label: 'Admins', icon: ShieldCheck, need: 'admins.manage', page: () => <Admins /> },
    { to: '/settings', label: 'Settings', icon: GearSix, page: () => <Settings /> },
  ] },
]
export const allowed = (need?: Permission) => !need || can(need)

type Stage = { at: 'loading' } | { at: 'offline'; message: string } | { at: 'claim' | 'login' | 'password' } | { at: 'in'; me: Me }
export function App() {
  const [stage, set] = useState<Stage>({ at: 'loading' })
  const load = async () => {
    try {
      const s = await api('GET', '/state'); if (s.needsSetup) return set({ at: 'claim' }); if (!s.signedIn) return set({ at: 'login' })
      const d = await api('GET', '/session'); setCsrf(d.csrf); setMe(d.admin); if (d.admin.mustChangePassword) return set({ at: 'password' })
      connect(); set({ at: 'in', me: d.admin })
    } catch (e) { set(e instanceof ApiError && e.status === 401 ? { at: 'login' } : { at: 'offline', message: (e as Error).message }) }
  }
  useEffect(() => { setSignedOut(() => { disconnect(); void load() }); void load() }, [])
  const signedIn = (csrf: string) => { setCsrf(csrf); void load() }
  return <>
    {stage.at !== 'in' && <div className="scene" aria-hidden><i /><i /></div>}
    {stage.at === 'offline' && <main className="grid min-h-dvh place-items-center p-6"><div className="w-full max-w-lg"><Notice tone="bad" action={<Button small onClick={load}>Try again</Button>}>{stage.message}</Notice></div></main>}
    {stage.at === 'claim' && <Claim done={signedIn} />}
    {stage.at === 'login' && <Login done={signedIn} />}
    {stage.at === 'password' && <NewPassword done={load} />}
    {stage.at === 'in' && <Shell key={stage.me.id} />}
    <Toasts />
  </>
}

function Shell() {
  const path = usePath().split('?')[0]!, status = useStatus(), live = useLive(), [slim, setSlim] = useState(store.get('slim') === '1'), [menu, setMenu] = useState(false), [find, setFind] = useState(false)
  useEffect(() => { const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setFind((v) => !v) } }; addEventListener('keydown', k); return () => removeEventListener('keydown', k) }, [])
  useEffect(() => setMenu(false), [path])
  const broken = useTopic<ResourceInfo[]>(can('resources.control') ? 'resources' : null)?.filter((r) => r.state === 'error').length ?? 0
  const master = getMe().isMaster, needsSetup = master && status && !status.configured
  useEffect(() => { if (needsSetup && path === '/') go('/setup', true) }, [needsSetup, path])
  const scene = <div className="scene" aria-hidden><i /><i /></div>
  if (path === '/setup' && master) return <>{scene}<Setup /></>
  const item = NAV.flatMap((g) => g.items).find((i) => i.to === path), dossier = /^\/players\/(\d+)$/.exec(path)
  const page = dossier && can('players.view') ? <Dossier key={dossier[1]} id={Number(dossier[1])} /> : !item ? <Gone text="This page does not exist." /> : allowed(item.need) ? item.page() : <Gone text="You do not have permission to see this page." />
  const side = (mobile: boolean) => {
    const narrow = slim && !mobile
    return <>
      <div className="brand"><Logo />{!narrow && 'Watchtower'}{mobile && <span className="ml-auto"><IconButton icon={X} label="Close menu" onClick={() => setMenu(false)} /></span>}</div>
      <nav aria-label="Main">
        {NAV.map((g) => { const items = g.items.filter((i) => allowed(i.need)); return items.length > 0 && <div key={g.group}>{!narrow && <h2>{g.group}</h2>}<ul>{items.map((i) => { const on = i.to === '/' ? path === '/' : path.startsWith(i.to), n = i.to === '/resources' ? broken : 0; return <li key={i.to}><Link to={i.to} title={narrow ? i.label : undefined} aria-current={on ? 'page' : undefined}><i.icon weight={on ? 'fill' : 'regular'} aria-hidden />{narrow ? <span className="sr-only">{i.label}</span> : i.label}{n > 0 && !narrow && <em title={`${n} with errors`}>{n}</em>}</Link></li> })}</ul></div> })}
      </nav>
      {!narrow && <p className="px-4 pb-2 text-sm text-faint">Made by marksmanx · v{__VERSION__}</p>}
      <div className="me">{!narrow && <Link to="/settings" className="min-w-0 flex-1 truncate font-medium text-soft hover:text-ink">{getMe().username}</Link>}<IconButton icon={SignOut} label="Sign out" onClick={async () => { await api('POST', '/logout'); location.href = '/' }} />{!mobile && <IconButton icon={slim ? CaretLineRight : CaretLineLeft} label={slim ? 'Widen the sidebar' : 'Narrow the sidebar'} onClick={() => { store.set('slim', slim ? '0' : '1'); setSlim(!slim) }} />}</div>
    </>
  }
  return <div className="shell">
    {scene}
    <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-30 focus:rounded-control focus:bg-accent focus:px-4 focus:py-2 focus:text-canvas">Skip to content</a>
    <div className="hidden lg:block"><aside className="side sticky top-0" data-slim={slim}>{side(false)}</aside></div>
    {menu && <div className="fixed inset-0 z-20 bg-[#05050acc] lg:hidden" onClick={() => setMenu(false)} onKeyDown={(e) => e.key === 'Escape' && setMenu(false)}><aside className="side rise bg-surface" style={{ width: 260 }} onClick={(e) => e.stopPropagation()}>{side(true)}</aside></div>}
    <div className="col max-lg:col-span-2">
      <div className="head"><ServerBar openMenu={() => setMenu(true)} openFind={() => setFind(true)} /><div className="px-3 pb-3"><Kpis /></div></div>
      <main id="main" className="body">
        {!live && status && <Notice tone="warn">Connection to Watchtower lost. Trying again. What you see may be out of date.</Notice>}
        {status?.lastError && status.state !== 'running' && <Notice tone="bad">{status.lastError}</Notice>}
        <UpdateNotice />
        {page}
      </main>
    </div>
    <Palette open={find} onClose={() => setFind(false)} />
    <Moderation />
  </div>
}
const Gone = ({ text }: { text: string }) => <div className="py-24 text-center"><h1 className="text-lg text-soft">{text}</h1><Link to="/" className="mt-3 inline-block text-tint underline">Go to the dashboard</Link></div>

function ServerBar({ openMenu, openFind }: { openMenu: () => void; openFind: () => void }) {
  const s = useStatus(), [ask, setAsk] = useState<'restart' | 'stop' | 'kill' | null>(null)
  const act = (a: string) => api('POST', `/server/${a}`), on = s?.state === 'running', off = s?.state === 'stopped' || s?.state === 'crashed', shut = s?.door === 'admin'
  const start = () => act('start').catch((e) => toast(e.message, 'bad'))
  return <header className="top">
    <span className="lg:hidden"><IconButton icon={List} label="Open menu" onClick={openMenu} /></span>
    {s ? <div className="who"><span className="dot" data-on={s.state} aria-hidden /><div><b>{s.name}</b><small aria-live="polite">{STATE[s.state][0]}{s.version && ` · ZexM ${s.version.replace(/^6M\s*/, '')}`}</small></div></div> : <div className="skeleton h-8 w-44" />}
    {s?.connect && <button type="button" className="ip" aria-label="Copy the connect address" title="Copy the address players connect to. Change it in Settings." onClick={() => navigator.clipboard.writeText(s.connect).then(() => toast('Address copied.'), () => toast('The browser did not allow copying.', 'bad'))}><code>{s.connect}</code><CopyIcon aria-hidden /></button>}
    <button type="button" onClick={openFind} className="look"><MagnifyingGlass aria-hidden />Find or act<kbd className="max-sm:hidden">Ctrl K</kbd></button>
    {s?.door && can('whitelist.manage') && <button type="button" role="switch" aria-checked={shut} className="tog" title="Only admins with a linked license can join" onClick={() => api('POST', '/server/maintenance', { on: !shut }).then(() => toast(shut ? 'Maintenance is over. The earlier rule applies again.' : 'Only admins can join now.'), (e) => toast(e.message, 'bad'))}><Wrench aria-hidden />Maintenance<i className="sw" aria-hidden /></button>}
    {s && can('server.control') && s.managed && s.configured && <div className="ctl" role="group" aria-label="Server control">
      <button type="button" data-a="start" disabled={!off} onClick={start}><Play weight="fill" aria-hidden />Start</button>
      <button type="button" disabled={!on} onClick={() => setAsk('restart')}><ArrowClockwise weight="bold" aria-hidden />Restart</button>
      <button type="button" data-a="stop" disabled={!on} onClick={() => setAsk('stop')}><Stop weight="fill" aria-hidden />Stop</button>
      <button type="button" data-a="stop" disabled={off} aria-label="Force kill" title="Force kill: closes the server at once" onClick={() => setAsk('kill')}><Power weight="bold" aria-hidden /></button>
    </div>}
    <Confirm open={ask !== null} onClose={() => setAsk(null)} title={{ restart: 'Restart the server?', stop: 'Stop the server?', kill: 'Force kill the server?' }[ask ?? 'stop']} action={{ restart: 'Restart', stop: 'Stop', kill: 'Force kill' }[ask ?? 'stop']} run={() => act(ask!)}>
      <p>{ask === 'kill' ? 'The server closes at once. Anything your scripts have not saved is lost.' : s?.players ? `${s.players} ${s.players === 1 ? 'player is' : 'players are'} connected and will be disconnected.` : 'Nobody is connected.'}</p>
      {ask !== 'kill' && s && !s.canType && <p>Watchtower was restarted while the server was running, so this first stop is a forced one.</p>}
    </Confirm>
  </header>
}
