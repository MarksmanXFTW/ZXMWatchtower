// Watchtower by marksmanx
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ClientMsg, Permission, ServerMsg, ServerStatus, Topic } from '@watchtower/protocol'

// API -------------------------------------------------------------------------
export class ApiError extends Error { status: number; code: string; constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code } }
let csrf = ''
export const setCsrf = (t: string) => { csrf = t }
export let onSignedOut = () => {}
export const setSignedOut = (f: () => void) => { onSignedOut = f }
export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  let r: Response
  try { r = await fetch(`/api${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), 'x-csrf-token': csrf }, body: body === undefined ? undefined : JSON.stringify(body) }) }
  catch { throw new ApiError(0, 'offline', 'Watchtower is not answering. Check that it is still running.') }
  const data = await r.json().catch(() => ({}))
  if (r.ok) return data
  const e = new ApiError(r.status, data.error?.code ?? 'error', data.error?.message ?? 'Something went wrong.')
  if (e.code === 'signed_out' || e.code === 'must_change_password') onSignedOut()
  throw e
}

/** Loads data, keeps the old data on screen while it reloads. */
export function useApi<T = any>(path: string | null) {
  const [s, set] = useState<{ data?: T; error?: string; loading: boolean; path: string | null }>({ loading: true, path })
  const run = useRef(0)
  const reload = useCallback(async () => {
    if (!path) return; const id = ++run.current
    set((o) => ({ ...o, loading: true }))
    try { const data = await api<T>('GET', path); if (id === run.current) set({ data, loading: false, path }) }
    catch (e: any) { if (id === run.current) set((o) => ({ data: o.path === path ? o.data : undefined, error: e.message, loading: false, path })) }
  }, [path])
  useEffect(() => { void reload() }, [reload])
  return { ...s, reload, set: (data: T) => set({ data, loading: false, path }) }
}

// Live data ---------------------------------------------------------------------
type Entry = { data: any; seq: number; subs: Set<() => void>; denied?: boolean }
const topics = new Map<Topic, Entry>(), waiting = new Map<string, (r: Extract<ServerMsg, { t: 'result' }>) => void>()
let ws: WebSocket | null = null, wanted = false, tries = 0, live = false
const liveSubs = new Set<() => void>()
const setLive = (v: boolean) => { if (live !== v) { live = v; liveSubs.forEach((f) => f()) } }
const send = (m: ClientMsg) => { if (ws?.readyState === 1) { ws.send(JSON.stringify(m)); return true } return false }
const day = 86400_000
function merge(topic: Topic, old: any, d: any) {
  if (topic === 'console') return [...(old ?? []), ...d].slice(-3000)
  if (topic === 'journal' || topic === 'audit') return [d, ...(old ?? [])].slice(0, 300)
  if (topic === 'telemetry') return [...(old ?? []), d].filter((p: any) => p.at > Date.now() - day).slice(-3000)
  return d
}
export function connect() {
  wanted = true; if (ws) return
  const s = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`); ws = s
  s.onopen = () => { tries = 0; setLive(true); for (const t of topics.keys()) send({ t: 'sub', topic: t }) }
  s.onmessage = (e) => {
    const m: ServerMsg = JSON.parse(e.data)
    if (m.t === 'result') { waiting.get(m.id)?.(m); waiting.delete(m.id); return }
    const x = topics.get(m.topic); if (!x) return
    if (m.t === 'denied') { x.denied = true; x.data = undefined }
    else if (m.t === 'snapshot') { x.denied = false; x.data = m.data; x.seq = m.seq }
    else { if (m.seq !== x.seq + 1) { send({ t: 'sub', topic: m.topic }); return } x.seq = m.seq; x.data = merge(m.topic, x.data, m.data) }
    x.subs.forEach((f) => f())
  }
  s.onclose = (e) => { if (ws === s) ws = null; setLive(false); if (e.code === 4401) return onSignedOut(); if (wanted) setTimeout(() => wanted && connect(), Math.min(500 * 2 ** tries++, 10_000)) }
}
export function disconnect() { wanted = false; ws?.close(); ws = null; topics.clear() }
export function useTopic<T = any>(topic: Topic | null): T | undefined {
  const sub = useCallback((f: () => void) => {
    if (!topic) return () => {}
    let x = topics.get(topic); if (!x) { x = { data: undefined, seq: 0, subs: new Set() }; topics.set(topic, x); send({ t: 'sub', topic }) }
    x.subs.add(f)
    return () => { x.subs.delete(f); if (!x.subs.size && topics.get(topic) === x) { topics.delete(topic); send({ t: 'unsub', topic }) } }
  }, [topic])
  return useSyncExternalStore(sub, () => (topic ? topics.get(topic)?.data : undefined))
}
export const useLive = () => useSyncExternalStore((f) => { liveSubs.add(f); return () => liveSubs.delete(f) }, () => live)
export function runCommand(line: string) {
  return new Promise<void>((ok, no) => {
    const id = crypto.randomUUID(), t = setTimeout(() => { waiting.delete(id); no(new Error('No answer from Watchtower.')) }, 6000)
    waiting.set(id, (r) => { clearTimeout(t); r.ok ? ok() : no(new Error(r.error?.message)) })
    if (!send({ t: 'cmd', id, name: 'console.run', data: { line } })) { clearTimeout(t); waiting.delete(id); no(new Error('Not connected to Watchtower.')) }
  })
}

// Session -------------------------------------------------------------------------
export interface Me { id: number; username: string; isMaster: boolean; mustChangePassword: boolean; license: string | null; discordId: string | null; permissions: Permission[] }
let me: Me | null = null
export const setMe = (m: Me | null) => { me = m }
export const getMe = () => me!
export const can = (p: Permission) => !!me && (me.isMaster || me.permissions.includes(p))
export const useStatus = () => useTopic<ServerStatus>('server.status')

// Pages -----------------------------------------------------------------------------
const navSubs = new Set<() => void>()
let guard: (() => boolean) | null = null
/** Asked before leaving a page with unsaved work. */
export const setGuard = (g: typeof guard) => { guard = g }
export function go(to: string, replace = false) { if (guard && !guard()) return; guard = null; history[replace ? 'replaceState' : 'pushState'](null, '', to); navSubs.forEach((f) => f()); scrollTo(0, 0) }
addEventListener('popstate', () => navSubs.forEach((f) => f()))
export const usePath = () => useSyncExternalStore((f) => { navSubs.add(f); return () => navSubs.delete(f) }, () => location.pathname + location.search)
/** A filter kept in the address, so Back and reload keep it. */
export function useQuery(key: string, fallback = ''): [string, (v: string) => void] {
  usePath(); const v = new URLSearchParams(location.search).get(key) ?? fallback
  return [v, (n) => { const q = new URLSearchParams(location.search); if (n && n !== fallback) q.set(key, n); else q.delete(key); if (key !== 'page') q.delete('page'); history.replaceState(null, '', `${location.pathname}${q.size ? `?${q}` : ''}`); navSubs.forEach((f) => f()) }]
}

// Small things --------------------------------------------------------------------------
/** Scripts that stand still this many milliseconds count as a stall, as in the daemon. */
export const STALL = 50
export function useNow(ms = 1000) { const [n, set] = useState(Date.now); useEffect(() => { const t = setInterval(() => set(Date.now()), ms); return () => clearInterval(t) }, [ms]); return n }
export function useDebounced<T>(v: T, ms = 250) { const [d, set] = useState(v); useEffect(() => { const t = setTimeout(() => set(v), ms); return () => clearTimeout(t) }, [v, ms]); return d }
export const ago = (t: number, now = Date.now()) => { const s = Math.max(0, Math.round((now - t) / 1000)); return s < 45 ? 'just now' : s < 3600 ? `${Math.max(1, Math.round(s / 60))} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : s < 86400 * 30 ? `${Math.round(s / 86400)} d ago` : new Date(t).toLocaleDateString() }
export const when = (t: number) => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
export const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
export const short = (s: number) => { const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60); return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m` }
export const size = (b: number) => (b > 1073741824 ? `${(b / 1073741824).toFixed(1)} GB` : b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`)
export function download(name: string, text: string, type = 'text/plain') { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000) }
export const store = { get: (k: string) => { try { return localStorage.getItem(`wt.${k}`) } catch { return null } }, set: (k: string, v: string) => { try { localStorage.setItem(`wt.${k}`, v) } catch { /* private mode */ } } }
