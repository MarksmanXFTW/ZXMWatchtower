// Watchtower by marksmanx
import { z } from 'zod'
import type { Db } from './db.ts'

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time such as 06:00.')
export const SettingsSchema = z.object({
  server: z.object({
    exe: z.string().default(''),                   // full path of 6m-serveur.exe
    dir: z.string().default(''),                   // folder that holds server.cfg
    managed: z.boolean().default(true),            // false: the launcher starts the server, Watchtower only watches
    autoStart: z.boolean().default(false),
    autoRestart: z.boolean().default(true),
    address: z.string().trim().regex(/^([\w.-]+(:\d{1,5})?)?$/, 'Write an address such as play.example.com:30120.').max(120).default(''),   // what players type; empty: the one on this PC
    startDatabase: z.boolean().default(true),      // start the launcher's MariaDB when server.cfg needs it
  }).prefault({}),
  moderation: z.object({
    appealUrl: z.union([z.literal(''), z.url({ protocol: /^https?$/ })]).default(''),
    mirrorBans: z.boolean().default(true),         // also write bans in ZexM's own list
    failClosed: z.boolean().default(false),        // refuse everyone while the daemon is down
    warnHoldSeconds: z.number().int().min(1).max(30).default(5),
  }).prefault({}),
  whitelist: z.object({ mode: z.enum(['off', 'admin', 'approved', 'discord']).default('off') }).prefault({}),
  discord: z.object({
    botEnabled: z.boolean().default(false),
    guildId: z.string().regex(/^\d{0,20}$/).default(''), roleId: z.string().regex(/^\d{0,20}$/).default(''),
    statusChannelId: z.string().regex(/^\d{0,20}$/).default(''),
  }).prefault({}),
  logs: z.object({ journalDays: z.number().int().min(1).max(3650).default(90) }).prefault({}),
  updates: z.object({ check: z.boolean().default(true) }).prefault({}),   // ask GitHub for a newer version
  backups: z.object({ daily: z.boolean().default(true), time: hhmm.default('05:00'), keep: z.number().int().min(1).max(90).default(7) }).prefault({}),
})
export type Settings = z.infer<typeof SettingsSchema>
export type SettingsPatch = { [K in keyof Settings]?: Partial<Settings[K]> }

export class SettingsStore {
  #db: Db; #value!: Settings
  onChange: ((s: Settings) => void)[] = []
  constructor(db: Db) { this.#db = db; this.reload() }
  reload() { this.#value = SettingsSchema.parse(this.raw('settings') ?? {}) }
  get value() { return this.#value }
  patch(patch: SettingsPatch) {
    const next: Record<string, unknown> = { ...this.#value }
    for (const [k, v] of Object.entries(patch)) next[k] = { ...(this.#value as any)[k], ...v }
    this.#value = SettingsSchema.parse(next)
    this.setRaw('settings', this.#value)
    for (const f of this.onChange) f(this.#value)
    return this.#value
  }
  raw<T = any>(key: string): T | undefined { const r = this.#db.get('SELECT value FROM settings WHERE key=?', key); return r && JSON.parse(r.value) }
  setRaw(key: string, value: unknown) {
    if (value === undefined) this.#db.run('DELETE FROM settings WHERE key=?', key)
    else this.#db.run('INSERT INTO settings VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at', key, JSON.stringify(value), Date.now())
  }
}
