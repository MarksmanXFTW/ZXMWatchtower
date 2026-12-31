// Watchtower by marksmanx
import { argon2, createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { promisify } from 'node:util'

const derive = promisify(argon2) as unknown as (alg: 'argon2id', p: Record<string, unknown>) => Promise<Buffer>
export const sha256 = (s: string | Buffer) => createHash('sha256').update(s).digest('hex')
export const randomToken = () => randomBytes(32).toString('base64url')
export const same = (a: string, b: string) => timingSafeEqual(Buffer.from(sha256(a)), Buffer.from(sha256(b)))

const COST = { memory: 65536, passes: 3, parallelism: 1, tagLength: 32 }   // 64 MiB
export async function hashPassword(password: string) {
  const nonce = randomBytes(16)
  const tag = await derive('argon2id', { message: password, nonce, ...COST })
  return `$argon2id$v=19$m=${COST.memory},t=${COST.passes},p=${COST.parallelism}$${nonce.toString('base64url')}$${tag.toString('base64url')}`
}
export async function verifyPassword(password: string, stored: string) {
  const m = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([\w-]+)\$([\w-]+)$/.exec(stored)
  if (!m) return false
  const tag = Buffer.from(m[5]!, 'base64url')
  const got = await derive('argon2id', { message: password, nonce: Buffer.from(m[4]!, 'base64url'), memory: +m[1]!, passes: +m[2]!, parallelism: +m[3]!, tagLength: tag.length })
  return timingSafeEqual(got, tag)
}

/** AES-256-GCM for webhook addresses and the bot token. The key lives in its own file, outside the database and backups. */
export class Vault {
  #key: Buffer
  constructor(file: string) {
    if (!existsSync(file)) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, randomBytes(32), { mode: 0o600, flag: 'wx' }) }
    this.#key = readFileSync(file)
    if (this.#key.length !== 32) throw new Error(`${file} is damaged. Restore it, or delete it and enter the Discord addresses again.`)
  }
  seal(text: string) {
    const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', this.#key, iv)
    return Buffer.concat([iv, c.update(text, 'utf8'), c.final(), c.getAuthTag()]).toString('base64')
  }
  open(sealed: string): string | null {
    try {
      const b = Buffer.from(sealed, 'base64'), d = createDecipheriv('aes-256-gcm', this.#key, b.subarray(0, 12))
      d.setAuthTag(b.subarray(-16))
      return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString('utf8')
    } catch { return null }
  }
}
