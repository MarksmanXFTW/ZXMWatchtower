// Watchtower by marksmanx
import type { IncomingMessage, Server } from 'node:http'
import { WebSocketServer, type WebSocket } from 'ws'
import { topicPermission, type ClientMsg, type ServerMsg, type Topic } from '@watchtower/protocol'
import { can, type Admin } from './auth.ts'
import { AppError } from './errors.ts'

interface Peer { ws: WebSocket; topics: Set<string>; resolve: () => Admin | null; admin: Admin; alive: boolean }
/** One WebSocket, many topics: a snapshot on subscribe, then numbered changes. */
export class Hub {
  #wss = new WebSocketServer({ noServer: true, maxPayload: 16_384 }); #peers = new Set<Peer>(); #seq = new Map<string, number>(); #timer: NodeJS.Timeout
  snapshot: (topic: Topic) => unknown = () => null
  run: (a: Admin, line: string) => void = () => {}
  constructor(http: Server, accept: (req: IncomingMessage) => (() => Admin | null) | null) {
    http.on('upgrade', (req, socket, head) => {
      const resolve = req.url === '/ws' ? accept(req) : null, admin = resolve?.()
      if (!admin) { socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); return }
      this.#wss.handleUpgrade(req, socket, head, (ws) => this.#add({ ws, topics: new Set(), resolve: resolve!, admin, alive: true }))
    })
    this.#timer = setInterval(() => { for (const p of this.#peers) { if (!p.alive || !p.resolve()) { p.ws.close(4401, 'signed out'); setTimeout(() => p.ws.terminate(), 1000).unref(); this.#peers.delete(p); continue } p.alive = false; p.ws.ping() } }, 20_000)
  }
  #add(p: Peer) {
    this.#peers.add(p)
    p.ws.on('pong', () => (p.alive = true)).on('close', () => this.#peers.delete(p)).on('error', () => p.ws.terminate())
    p.ws.on('message', (raw) => { let m: ClientMsg; try { m = JSON.parse(String(raw)) } catch { return } if (m && typeof m === 'object') this.#message(p, m) })
  }
  #send(p: Peer, m: ServerMsg) { if (p.ws.readyState === 1) p.ws.send(JSON.stringify(m)) }
  #message(p: Peer, m: ClientMsg) {
    const a = p.resolve(); if (!a) return p.ws.close(4401, 'signed out'); p.admin = a
    if (m.t === 'unsub') return void p.topics.delete(m.topic)
    if (m.t === 'sub') {
      const need = topicPermission(String(m.topic)); if (need === undefined || (need && !can(a, need)) || p.topics.size > 50) return this.#send(p, { t: 'denied', topic: m.topic })
      p.topics.add(m.topic); return this.#send(p, { t: 'snapshot', topic: m.topic, seq: this.#seq.get(m.topic) ?? 0, data: this.snapshot(m.topic) })
    }
    if (m.t === 'cmd' && m.name === 'console.run') {
      const id = String(m.id)
      try { this.run(a, String(m.data?.line ?? '')); this.#send(p, { t: 'result', id, ok: true }) }
      catch (e) { this.#send(p, { t: 'result', id, ok: false, error: e instanceof AppError ? { code: e.code, message: e.message } : { code: 'error', message: 'Something went wrong.' } }) }
    }
  }
  publish(topic: Topic, data: unknown) {
    const seq = (this.#seq.get(topic) ?? 0) + 1; this.#seq.set(topic, seq); let text: string | null = null
    for (const p of this.#peers) {
      if (!p.topics.has(topic) || p.ws.readyState !== 1) continue
      if (topic === 'console' && p.ws.bufferedAmount > 1 << 20) continue   // the gap in seq makes the panel ask again
      p.ws.send((text ??= JSON.stringify({ t: 'delta', topic, seq, data })))
    }
  }
  /** Rights changed: drop what is no longer allowed. */
  recheck(adminId?: number) {
    for (const p of this.#peers) {
      if (adminId !== undefined && p.admin.id !== adminId) continue
      const a = p.resolve(); if (!a) { p.ws.close(4401, 'signed out'); continue } p.admin = a
      for (const t of p.topics) { const need = topicPermission(t); if (need && !can(a, need)) { p.topics.delete(t); this.#send(p, { t: 'denied', topic: t as Topic }) } }
    }
  }
  close() { clearInterval(this.#timer); for (const p of this.#peers) p.ws.terminate(); this.#wss.close() }
}
