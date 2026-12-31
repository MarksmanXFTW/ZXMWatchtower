// Watchtower by marksmanx
import { WEBHOOK_CATEGORIES, formatDuration, type WebhookCategory } from '@watchtower/protocol'
import type { Vault } from './crypto.ts'
import type { Db, Row } from './db.ts'
import { bad, missing } from './errors.ts'
import type { Actor, Logs } from './logs.ts'

const COLORS = { info: 0x60a5fa, ok: 0x4ade80, warn: 0xfbbf24, danger: 0xfb7185, pink: 0xffb0c8 }
export interface Embed { title: string; description?: string; color: number; timestamp: string; fields?: { name: string; value: string; inline?: boolean }[]; footer?: { text: string } }
/** Player names and reasons must not become Discord formatting or mentions. */
export const plain = (s: unknown, max = 1000) => String(s ?? '').replace(/([\\*_~`|>#[\]()@<])/g, '\\$1').slice(0, max)
const URL_RULE = /^https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d{5,25}\/[\w-]{20,200}$/

export class Webhooks {
  #db: Db; #vault: Vault; #logs: Logs; #timer: NodeJS.Timeout | null = null; #busy = new Set<string>(); #pause = new Map<string, number>()
  serverName: () => string; #rule: RegExp
  constructor(db: Db, vault: Vault, logs: Logs, serverName: () => string, rule = URL_RULE) {
    this.#db = db; this.#vault = vault; this.#logs = logs; this.serverName = serverName; this.#rule = rule
    logs.on('journal', (r) => this.#journal(r)).on('audit', (r) => this.#audit(r))
  }
  start() { this.#timer = setInterval(() => void this.flush(), 1500) }
  close() { if (this.#timer) clearInterval(this.#timer) }

  list() {
    const rows = new Map(this.#db.all('SELECT * FROM webhooks').map((r) => [r.category, r]))
    return Object.entries(WEBHOOK_CATEGORIES).map(([category, label]) => {
      const r = rows.get(category), url = r && this.#vault.open(r.url_encrypted)
      return { category, label, configured: !!r, enabled: !!r?.enabled, hint: r ? (url ? `…${url.slice(-4)}` : 'Unreadable. Enter it again.') : null,
        queued: this.#db.get("SELECT count(*) n FROM webhook_deliveries WHERE category=? AND status='queued'", category)!.n, lastError: this.#db.get('SELECT last_error FROM webhook_deliveries WHERE category=? AND last_error IS NOT NULL ORDER BY id DESC LIMIT 1', category)?.last_error ?? null }
    })
  }
  save(actor: Actor, category: WebhookCategory, p: { url?: string | null; enabled?: boolean }) {
    if (!(category in WEBHOOK_CATEGORIES)) throw missing('Category')
    if (p.url === null) this.#db.run('DELETE FROM webhooks WHERE category=?', category)
    else if (p.url !== undefined) {
      if (!this.#rule.test(p.url.trim())) throw bad('This is not a Discord webhook address. It starts with https://discord.com/api/webhooks/')
      this.#db.run('INSERT INTO webhooks VALUES (?,?,1,?) ON CONFLICT(category) DO UPDATE SET url_encrypted=excluded.url_encrypted, enabled=1, updated_at=excluded.updated_at', category, this.#vault.seal(p.url.trim()), Date.now())
      this.#db.run("DELETE FROM webhook_deliveries WHERE category=? AND status='failed'", category)
    }
    if (p.enabled !== undefined) this.#db.run('UPDATE webhooks SET enabled=? WHERE category=?', p.enabled ? 1 : 0, category)
    this.#logs.audit(actor, { action: 'discord.webhook', targetType: 'webhook', targetId: category, after: { url: p.url === undefined ? undefined : p.url === null ? 'removed' : 'changed', enabled: p.enabled } })
  }
  async test(category: WebhookCategory) {
    if (!this.#db.get('SELECT 1 FROM webhooks WHERE category=?', category)) throw missing('Webhook')
    const r = await this.#send(category, [{ title: 'Watchtower is connected', description: `${WEBHOOK_CATEGORIES[category]} from ${plain(this.serverName())} will appear here.`, color: COLORS.pink, timestamp: new Date().toISOString() }])
    if (!r.ok) throw bad(`Discord did not accept the message: ${r.error}`)
  }

  queue(category: WebhookCategory, e: Omit<Embed, 'timestamp' | 'footer'>, at = Date.now()) {
    const w = this.#db.get('SELECT enabled FROM webhooks WHERE category=?', category); if (!w?.enabled) return
    const embed: Embed = { ...e, title: e.title.slice(0, 250), timestamp: new Date(at).toISOString(), footer: { text: `${this.serverName().slice(0, 100)} · Watchtower` } }
    this.#db.run('INSERT INTO webhook_deliveries(category,payload,next_attempt_at) VALUES (?,?,?)', category, JSON.stringify(embed), Date.now())
  }
  async flush() {
    const due = this.#db.all("SELECT DISTINCT category FROM webhook_deliveries WHERE status='queued' AND next_attempt_at<=?", Date.now())
    await Promise.all(due.map(async ({ category }) => {
      if (this.#busy.has(category) || (this.#pause.get(category) ?? 0) > Date.now()) return
      this.#busy.add(category)
      try {
        const rows = this.#db.all("SELECT * FROM webhook_deliveries WHERE category=? AND status='queued' AND next_attempt_at<=? ORDER BY id LIMIT 10", category, Date.now())
        const r = await this.#send(category, rows.map((x) => JSON.parse(x.payload)))
        if (r.retryAfter) this.#pause.set(category, Date.now() + r.retryAfter)
        for (const x of rows) {
          if (r.ok) this.#db.run('DELETE FROM webhook_deliveries WHERE id=?', x.id)
          else if (r.retryAfter) this.#db.run('UPDATE webhook_deliveries SET next_attempt_at=? WHERE id=?', Date.now() + r.retryAfter, x.id)
          else this.#db.run('UPDATE webhook_deliveries SET status=?, attempts=attempts+1, last_error=?, next_attempt_at=? WHERE id=?', r.permanent || x.attempts >= 7 ? 'failed' : 'queued', r.error!, Date.now() + Math.min(5000 * 2 ** x.attempts, 600_000), x.id)
        }
      } finally { this.#busy.delete(category) }
    }))
  }
  async #send(category: string, embeds: Embed[]): Promise<{ ok: boolean; error?: string; permanent?: boolean; retryAfter?: number }> {
    const row = this.#db.get('SELECT url_encrypted FROM webhooks WHERE category=?', category), url = row && this.#vault.open(row.url_encrypted)
    if (!url) return { ok: false, permanent: true, error: 'The saved address cannot be read. Enter it again.' }
    try {
      const r = await fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000), headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'Watchtower', embeds, allowed_mentions: { parse: [] } }) })
      if (r.ok) return { ok: true }
      if (r.status === 429) { const b: any = await r.json().catch(() => ({})); return { ok: false, error: 'Discord asked to slow down.', retryAfter: Math.min(Math.max(Number(b.retry_after ?? 5) * 1000, 500), 3600_000) } }
      return { ok: false, permanent: r.status >= 400 && r.status < 500, error: r.status === 404 || r.status === 401 ? 'This webhook no longer exists in Discord.' : `HTTP ${r.status}` }
    } catch (e: any) { return { ok: false, error: e.name === 'TimeoutError' ? 'Discord did not answer in time.' : 'Discord could not be reached.' } }
  }

  // What goes where ------------------------------------------------------------
  #journal(r: Row) {
    const who = r.player_name ? plain(r.player_name, 200) : 'Unknown', d = r.data ?? {}
    const f = (name: string, value: unknown, inline = true) => ({ name, value: plain(value) || '-', inline })
    if (r.event === 'ban.create') this.queue('bans', { title: `${d.ban}: player banned`, color: COLORS.danger, fields: [f('Player', r.player_name ?? 'Identifier only'), f('By', d.by), f('Length', d.expiresAt ? formatDuration((d.expiresAt - r.at) / 1000) : 'Permanent'), f('Reason', d.reason, false)] }, r.at)
    else if (r.event === 'ban.revoke') this.queue('bans', { title: `${d.ban}: ban lifted`, color: COLORS.ok, fields: [f('Player', r.player_name ?? 'Identifier only'), f('By', d.by), f('Reason', d.reason, false)] }, r.at)
    else if (r.event === 'warn.create' || r.event === 'player.kick') this.queue('warns_kicks', { title: r.event === 'player.kick' ? 'Player kicked' : `${d.warn}: player warned`, color: COLORS.warn, fields: [f('Player', r.player_name), f('By', d.by), f('Reason', d.reason, false)] }, r.at)
    else if (r.category === 'connection') this.queue('joins_leaves', { title: { 'connection.join': 'Joined', 'connection.leave': 'Left', 'connection.refused': 'Refused at the door' }[r.event as string] ?? 'Connection', description: plain(r.message), color: r.event === 'connection.join' ? COLORS.ok : r.event === 'connection.refused' ? COLORS.danger : COLORS.info }, r.at)
    else if (r.category === 'death') this.queue('deaths', { title: 'Death', description: plain(r.message), color: COLORS.danger }, r.at)
    else if (r.category === 'chat') this.queue('chat', { title: who, description: plain(d.text ?? r.message, 2000), color: COLORS.info }, r.at)
    else if (r.category === 'anticheat' || r.category === 'explosion') this.queue('security', { title: r.category === 'explosion' ? 'Explosion' : 'Anti-cheat', description: plain(r.message), color: r.severity === 'info' ? COLORS.info : COLORS.warn }, r.at)
    else if (r.category === 'server') this.queue('server_status', { title: { 'server.start': 'Server online', 'server.stop': 'Server offline', 'server.crash': 'Server crashed', 'server.announce': 'Announcement' }[r.event as string] ?? 'Server', description: plain(r.message), color: r.severity === 'danger' ? COLORS.danger : r.event === 'server.start' ? COLORS.ok : COLORS.info }, r.at)
  }
  #audit(r: Row) {
    if (r.action === 'auth.login') { if (r.outcome === 'denied') this.queue('security', { title: 'Failed panel login', description: `Username: ${plain(r.admin_name)}`, color: COLORS.warn }, r.at); return }
    if (/^(ban|warn)\.(create|revoke)$|^player\.kick$|^note\./.test(r.action)) return   // sent by the journal, or private
    this.queue('admin_actions', { title: r.action, description: `**${plain(r.admin_name)}** via ${r.origin}${r.target_name ? ` on ${plain(r.target_name)}` : ''}`, color: r.outcome === 'ok' ? COLORS.info : COLORS.warn }, r.at)
  }
}
