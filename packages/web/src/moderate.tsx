// Watchtower by marksmanx
// Message, warn, kick or ban one or many people, from any page. Shell shows the dialogs.
import { useSyncExternalStore } from 'react'
import type { Permission } from '@watchtower/protocol'
import { ChatText, Eye, Gavel, SignOut, Warning, type Icon } from '@phosphor-icons/react'
import { api, can, go } from './lib.ts'
import { cx, toast } from './ui.tsx'
import { BanDialog, TextDialog, bulk } from './pages/Actions.tsx'

export interface Who { id: number; name: string }
export type Act = 'message' | 'warn' | 'kick' | 'ban' | 'everyone'
interface Job { act: Act; who: Who[]; done?: () => unknown }
let job: Job | null = null; const subs = new Set<() => void>(), set = (j: Job | null) => { job = j; subs.forEach((f) => f()) }
export const moderate = (act: Act, who: Who[], done?: () => unknown) => set({ act, who, done })
export const ACTS: { act: Exclude<Act, 'everyone'>; label: string; icon: Icon; need: Permission; live?: boolean; bad?: boolean }[] = [
  { act: 'message', label: 'Message', icon: ChatText, need: 'players.message', live: true }, { act: 'warn', label: 'Warn', icon: Warning, need: 'warns.create' },
  { act: 'kick', label: 'Kick', icon: SignOut, need: 'players.kick', live: true }, { act: 'ban', label: 'Ban', icon: Gavel, need: 'bans.create', bad: true },
]
export function Moderation() {
  const j = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => job), who = j?.who ?? [], name = who.length === 1 ? who[0]!.name : `${who.length} players`, close = () => set(null)
  const run = (action: string, one: string, many: string) => async (text: string) => {
    if (who.length === 1) { await api('POST', `/players/${who[0]!.id}/${action}`, action === 'message' ? { text } : { reason: text }); toast(one) } else await bulk({ action, ids: who.map((w) => w.id), text }, many)
    void j?.done?.()
  }
  return <>
    <TextDialog open={j?.act === 'message'} onClose={close} title={`Message ${name}`} label="Message" action="Send" run={run('message', 'Message sent.', 'got the message')} />
    <TextDialog open={j?.act === 'warn'} onClose={close} title={`Warn ${name}`} label="Reason" reasons help="It covers their screen until they hold a key to accept it. Someone offline sees it when they join." action="Warn" run={run('warn', 'Warning recorded.', 'warned')} />
    <TextDialog open={j?.act === 'kick'} onClose={close} title={`Kick ${name}`} label="Reason" reasons help="The player reads this, and can join again." action="Kick" danger run={run('kick', 'Kicked.', 'kicked')} />
    <TextDialog open={j?.act === 'everyone'} onClose={close} title="Kick everyone?" label="Reason" help="Every player is disconnected and reads this. You and the master admin stay." action="Kick everyone" danger run={async (reason) => { const r = await api('POST', '/players/kick-all', { reason }); toast(`${r.done} ${r.done === 1 ? 'player' : 'players'} kicked.`) }} />
    <BanDialog open={j?.act === 'ban'} onClose={close} players={who} onDone={() => void j?.done?.()} />
  </>
}
/** Inspect, warn, kick and ban, shown when the pointer or the keyboard is on a row. */
export function RowActions({ who, online = true, inline, done }: { who: Who; online?: boolean; inline?: boolean; done?: () => unknown }) {
  return <span className={cx(inline ? 'flex justify-end' : 'hov')}><button type="button" className="ic" aria-label={`Inspect ${who.name}`} title="Inspect" onClick={() => go(`/players/${who.id}`)}><Eye aria-hidden /></button>
    {ACTS.filter((a) => a.act !== 'message' && can(a.need)).map((a) => <button type="button" key={a.act} className="ic" data-bad={a.bad} disabled={a.live && !online} aria-label={`${a.label} ${who.name}`} title={a.label} onClick={() => moderate(a.act, [who], done)}><a.icon aria-hidden /></button>)}</span>
}
