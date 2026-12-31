// Watchtower by marksmanx
import type { AnnounceStyle, Capability, Permission } from '@watchtower/protocol'

export interface Person { id: number; name: string; ping: number; distance: number; alive: boolean; frozen: boolean; bucket: number }
export interface Self { noclip: boolean; god: boolean; invisible: boolean; names: boolean; spectate?: number; back: number; bucket: number; timeFrozen: boolean }
export interface Favorite { id: number; admin_id: number | null; label: string; x: number; y: number; z: number; heading: number | null }
export interface Template { id: number; label: string; reason: string; duration_seconds: number | null }
export interface MenuData {
  admin: string; master: boolean; permissions: Permission[]; templates: Template[]; favorites: Favorite[]; caps: Record<string, Capability>
  facts: Record<string, { playerId: number; warns: number; bans: number; playtime: number }>; players: Person[]; self: Self; me: number; server: string
}
export interface Warning { id: number; publicId: string; reason: string; author: string; seconds: number; more: number }
export interface Note { text: string; author: string; style?: AnnounceStyle }
export interface Result { ok: boolean; error?: string; extra?: { ban?: string; favorites?: Favorite[]; removed?: number; count?: number }; self?: Self }

/** An empty Lua table may arrive as {} instead of []. */
export const list = <T,>(v: T[] | Record<string, T> | undefined): T[] => Array.isArray(v) ? v : Object.values(v ?? {})
export async function ask<T = Result>(name: string, data: unknown = {}): Promise<T> {
  const r = await fetch(`https://watchtower/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify(data) })
  return r.json()
}
/** "30m", "12h", "7d", "2w" in seconds. Empty or "perm" is permanent (null). undefined: not understood. */
export function seconds(text: string): number | null | undefined {
  const t = text.trim().toLowerCase(); if (!t || t.startsWith('perm')) return null
  const m = /^(\d{1,5})\s*(m|h|d|w)/.exec(t); if (!m || m[1] === '0') return undefined
  return Number(m[1]) * { m: 60, h: 3600, d: 86400, w: 604800 }[m[2] as 'm' | 'h' | 'd' | 'w']
}
export const WEATHER: [string, string][] = [['am_clear_cool', 'Clear sky'], ['am_highpressure_cool', 'Fine weather'], ['am_mixed', 'Mixed sky'], ['am_overcast_light', 'Light overcast'], ['am_overcast_bright', 'Bright overcast'], ['am_haze', 'Haze'], ['am_misty', 'Mist'], ['am_fog', 'Fog'], ['am_drizzle', 'Drizzle'], ['am_rain', 'Rain'], ['am_heavyshowera', 'Heavy shower'], ['am_thunder_lightning', 'Thunder and lightning'], ['sandstorm', 'Sandstorm']]
