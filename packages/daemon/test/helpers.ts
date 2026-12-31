// Watchtower by marksmanx
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp, type Options } from '../src/app.ts'

export const temp = () => { const dir = mkdtempSync(join(tmpdir(), 'wt-test-')); return { dir, clean: () => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch { /* a file is still held: the temp folder is cleaned by the system */ } } } }
export const SERVER_CFG = 'endpoint_add_tcp "127.0.0.1:39991"\nsv_hostname "Test ^1City"\nset db_password "hunter22"\nensure chat\nensure nothere\n'
export function fakeServerDir(root: string) {
  const dir = join(root, 'game', 'serveur'); mkdirSync(join(dir, 'resources', '[system]', 'chat'), { recursive: true })
  writeFileSync(join(root, 'game', '6m-serveur.exe'), ''); writeFileSync(join(dir, 'server.cfg'), SERVER_CFG); writeFileSync(join(dir, 'config.cfg'), '# world\nset 6m_trains 0\n')
  writeFileSync(join(dir, 'resources', '[system]', 'chat', 'fxmanifest.lua'), "fx_version 'cerulean'\ndescription 'The chat'\nversion '1.0'\n")
  return dir
}
export const PASSWORD = 'correct horse battery'
export class Client {
  base: string; cookie = ''; csrf = ''
  constructor(base: string) { this.base = base }
  async raw(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const r = await fetch(this.base + path, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), cookie: this.cookie, 'x-csrf-token': this.csrf, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
    const set = r.headers.get('set-cookie'); if (set) this.cookie = set.split(';')[0]!
    const text = await r.text(); let data: any = text; try { data = JSON.parse(text) } catch { /* text */ }
    return { status: r.status, data, headers: r.headers }
  }
  async ok(method: string, path: string, body?: unknown) { const r = await this.raw(method, `/api${path}`, body); if (r.status !== 200) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(r.data)}`); return r.data }
  async fails(method: string, path: string, body?: unknown) { const r = await this.raw(method, `/api${path}`, body); if (r.status === 200) throw new Error(`${method} ${path} should have failed`); return { status: r.status, ...r.data.error } as { status: number; code: string; message: string } }
  async login(username: string, password: string) { const r = await this.ok('POST', '/login', { username, password }); this.csrf = r.csrf; return this }
}
/** The Lua resource, in a few lines. */
export class FakeResource {
  base: string; token: string; orders: any[] = []; results: any[] = []; running = true; loop: Promise<void> = Promise.resolve(); answer = (o: any): any => ({ id: o.id, ok: true })
  #abort = new AbortController()
  constructor(base: string, token: string) { this.base = base; this.token = token }
  async call(path: string, body: unknown, token = this.token) { const r = await fetch(`${this.base}/bridge/v1${path}`, { method: 'POST', signal: this.#abort.signal, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) }); return { status: r.status, data: (await r.json()) as any } }
  async start(players: any[] = [], boot = 'b1') { const h = await this.call('/hello', { version: '0.1.0', boot, caps: { 'player.freeze': { state: 'ready' } }, players, resources: { chat: 'started' } }); this.loop = this.#poll(); return h.data }
  async #poll() { while (this.running) try { const { data } = await this.call('/poll', { results: this.results.splice(0) }); for (const o of data.orders) { this.orders.push(o); const a = this.answer(o); if (a) this.results.push(a) } } catch { if (!this.running) return } }
  events(...events: any[]) { return this.call('/events', { events }) }
  async stop() { this.running = false; this.#abort.abort(); await this.loop }
}
export async function setup(o: Partial<Options> = {}) {
  const t = temp(), wt = await createApp({ dataDir: join(t.dir, 'data'), host: '127.0.0.1', port: 0, ...o }), base = await wt.listen()
  const c = new Client(base), r = await c.ok('POST', '/claim', { pin: wt.auth.newPin(), username: 'owner', password: PASSWORD }); c.csrf = r.csrf
  return { wt, base, c, dir: t.dir, async done() { await wt.close(); t.clean() } }
}
export const until = async <T>(f: () => T | Promise<T>, ms = 5000): Promise<NonNullable<T>> => { const end = Date.now() + ms; for (;;) { const v = await f(); if (v) return v as any; if (Date.now() > end) throw new Error(`Timed out: ${f}`); await new Promise((r) => setTimeout(r, 25)) } }
