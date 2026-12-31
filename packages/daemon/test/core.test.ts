// Watchtower by marksmanx
import assert from 'node:assert/strict'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { test } from 'node:test'
import { diffLines, formatDuration } from '@watchtower/protocol'
import { ConfigFiles, maskSecrets, tokenize, validate, withConvar } from '../src/cfg.ts'
import { hashPassword, Vault, verifyPassword } from '../src/crypto.ts'
import { Db } from '../src/db.ts'
import { Logs, SYSTEM } from '../src/logs.ts'
import { Moderation, parseIdentifiers } from '../src/moderation.ts'
import { parseRecipe } from '../src/recipes.ts'
import { nextRun } from '../src/schedule.ts'
import { LogTail, parseLogLine } from '../src/server.ts'
import { SettingsStore } from '../src/settings.ts'
import { parseDuration } from '../src/bot.ts'
import { fakeServerDir, temp } from './helpers.ts'

const core = () => { const db = new Db(':memory:'), logs = new Logs(db), s = new SettingsStore(db), m = new Moderation(db, logs, s); return { db, logs, s, m } }
const ids = (l: string, net = 'n1') => parseIdentifiers([`license:${l}`, `license2:${l}`, `net:${net}`])

test('durations and diffs', () => {
  assert.equal(formatDuration(2 * 86400 + 4 * 3600 + 5), '2 days 4 hours'); assert.equal(formatDuration(30), 'less than a minute')
  assert.deepEqual(diffLines('a\nb\nc', 'a\nx\nc').map((d) => d.kind + d.text), ['samea', 'delb', 'addx', 'samec'])
  assert.deepEqual(diffLines('a\r\nb', 'a\nb').filter((d) => d.kind !== 'same'), [])
  assert.equal(parseDuration('7d'), 604800); assert.equal(parseDuration('perm'), null); assert.equal(parseDuration('soon'), undefined)
})
test('config: tokens, secrets, validation', () => {
  assert.deepEqual(tokenize('set a "b c" # x').tokens.map((t) => t.text), ['set', 'a', 'b c']); assert.equal(tokenize('set a "b').open, true)
  const m = maskSecrets('set mysql_connection_string "mysql://u:pw@h/d"\nset x "https://bob:pw@h"\nsv_hostname "Hi"\nset 6m_demandes_web_cle abcdef')
  assert.ok(!/pw|abcdef/.test(m)); assert.ok(m.includes('sv_hostname "Hi"'))
  const p = validate('server.cfg', 'set a\nset b 1\nset b 2\nensure ghost\nbanana\nset c "x', new Set(['chat']))
  assert.deepEqual(p.map((x) => [x.line, x.level]), [[1, 'error'], [3, 'warn'], [4, 'warn'], [5, 'warn'], [6, 'error'], [1, 'warn']])
  assert.equal(validate('config.cfg', m, null).filter((x) => x.level === 'error').length, 3, 'saving a masked value is refused')
  assert.equal(withConvar('set 6m_outils 0 # tools\n', '6m_outils', '1'), 'set 6m_outils 1 # tools\n'); assert.match(withConvar('a', 'b', '1'), /a\nset b 1\n$/)
})
test('config files: exec, port, host name, no path escape', () => {
  const t = temp(), dir = fakeServerDir(t.dir), c = new ConfigFiles(() => dir)
  assert.equal(c.port(), 39991); assert.equal(c.hostname(), 'Test City'); appendFileSync(join(dir, 'server.cfg'), 'exec more.cfg\nexec ../../out.cfg\n'); writeFileSync(join(dir, 'more.cfg'), 'set hidden_value 5\n')
  assert.equal(c.convar('hidden_value'), '5'); assert.throws(() => c.read('../server.cfg')); assert.throws(() => c.read('sixm-secrets.cfg')); t.clean()
})
test('passwords and vault', async () => {
  const h = await hashPassword('secret password'); assert.ok(h.startsWith('$argon2id$')); assert.ok(await verifyPassword('secret password', h)); assert.ok(!(await verifyPassword('Secret password', h))); assert.ok(!(await verifyPassword('', '')))
  const t = temp(), v = new Vault(join(t.dir, 'k')), s = v.seal('héllo'); assert.equal(new Vault(join(t.dir, 'k')).open(s), 'héllo'); assert.equal(v.open(s.slice(0, -4) + 'AAA='), null); t.clean()
})
test('players: one record per person, net never identifies', () => {
  const { m } = core(), a = m.identify('Ann', ids('aaa')), b = m.identify('Bob', ids('bbb')); assert.notEqual(a, b)
  assert.equal(m.identify('Ann2', ids('aaa', 'n9')), a); assert.equal(m.player(a).name, 'Ann2'); assert.throws(() => m.identify('X', parseIdentifiers(['net:n1'])))
  assert.equal(m.searchPlayers({ text: '%' }, new Map()).total, 0, 'wildcards are escaped'); assert.equal(m.searchPlayers({ text: 'license:bbb' }, new Map()).rows[0]!.id, b); assert.equal(m.searchPlayers({ filter: 'online' }, new Map([[4, b]])).total, 1); assert.equal(m.searchPlayers({ text: '4' }, new Map([[4, b]])).rows[0]!.id, b)
})
test('bans: every identifier, expiry, revoke, attribution', () => {
  const { db, m, s } = core(), p = m.identify('Ann', ids('aaa')); let kicked = 0; m.onBan = () => kicked++
  const b = m.ban(SYSTEM, { playerId: p, reason: ' ramming ', durationSeconds: 3600 }); assert.equal(b.public_id, 'WT-BAN-1001'); assert.equal(b.reason, 'ramming'); assert.equal(kicked, 1)
  assert.ok(m.findBan(parseIdentifiers(['license2:aaa']))); assert.equal(m.findBan(parseIdentifiers(['net:n1'])), null, 'net is never enough'); assert.throws(() => m.ban(SYSTEM, { playerId: p, reason: 'x', durationSeconds: null }), /Already banned/)
  s.patch({ moderation: { appealUrl: 'https://a.b/c' } }); const msg = m.banMessage(b, 'City'); assert.match(msg, /banned from City\nBan ID: WT-BAN-1001\nReason: ramming\nTime left: 59 minutes\nAppeal: https:\/\/a\.b\/c/)
  db.run('UPDATE bans SET created_at=1, expires_at=2 WHERE id=?', b.id); assert.equal(m.findBan(ids('aaa')), null); assert.equal(m.banById('wt-ban-1001').status, 'expired')
  const perm = m.ban(SYSTEM, { playerId: p, reason: 'again', durationSeconds: null }); assert.throws(() => m.revoke(SYSTEM, perm.id, ' ')); m.revoke(SYSTEM, perm.id, 'appeal'); assert.equal(m.findBan(ids('aaa')), null); assert.throws(() => m.revoke(SYSTEM, perm.id, 'x'))
  assert.throws(() => m.ban(SYSTEM, { identifiers: ['net:n1'], reason: 'x', durationSeconds: null })); assert.throws(() => m.ban(SYSTEM, { playerId: p, reason: 'x', durationSeconds: 5 }))
  assert.throws(() => m.addEvidence(SYSTEM, perm.id, { url: 'javascript:alert(1)' }))
})
test('merge moves history and widens the ban', () => {
  const { m } = core(), a = m.identify('Old', ids('old')), b = m.identify('New', ids('new')); m.warn(SYSTEM, a, 'w'); m.ban(SYSTEM, { playerId: a, reason: 'x', durationSeconds: null }); m.addPlaytime(a, 100)
  m.merge(SYSTEM, a, b); assert.ok(m.findBan(ids('new')), 'the new license is now banned too'); const d = m.dossier(a); assert.equal(d.player.id, b); assert.equal(d.warns.length, 1); assert.equal(d.player.playtime_seconds, 100); assert.equal(m.identify('Again', ids('old')), b)
})
test('warnings and whitelist', () => {
  const { m } = core(), p = m.identify('Ann', ids('aaa')), w = m.warn(SYSTEM, p, 'slow down'); assert.equal(m.pendingWarns(p).length, 1); m.acknowledge(w.id, p + 1); assert.equal(m.pendingWarns(p).length, 1); m.acknowledge(w.id, p); assert.equal(m.pendingWarns(p).length, 0)
  m.whitelistToggle(SYSTEM, p, true); assert.ok(m.isWhitelisted(ids('aaa'))); m.whitelistToggle(SYSTEM, p, false); assert.ok(!m.isWhitelisted(ids('aaa')))
  const code = m.requestAccess('license:zzz', 'Zed'); assert.equal(m.requestAccess('license:zzz', 'Zed'), code); assert.equal(m.linkDiscord(code.toLowerCase(), '123456789012345678'), 'Zed'); assert.equal(m.discordOf(ids('zzz')), '123456789012345678'); assert.equal(m.linkDiscord(code, '1'), null)
})
test('journal search and tamper-evident audit', () => {
  const { db, logs } = core(); for (let i = 0; i < 5; i++) logs.audit(SYSTEM, { action: `a.${i}`, after: { i } }); assert.deepEqual(logs.verifyAudit(), { ok: true, rows: 5, brokenAt: null })
  assert.throws(() => db.run('UPDATE audit_logs SET admin_name=?', 'x')); assert.throws(() => db.run('DELETE FROM audit_logs')); db.run('DROP TRIGGER audit_no_update'); db.run("UPDATE audit_logs SET admin_name='x' WHERE id=3"); assert.equal(logs.verifyAudit().brokenAt, 3)
  logs.write({ category: 'chat', event: 'chat.message', message: 'Ann: hello "world" (test)' }); assert.equal(logs.search({ text: 'hel "wor' }).length, 1); assert.equal(logs.search({ text: 'zzz' }).length, 0); assert.equal(logs.search({ text: '"(*' }).length, 1); assert.equal(logs.prune(-1), 1); assert.equal(logs.search({ text: 'hello' }).length, 0)
})
test('schedules: next run', () => {
  const from = new Date(2026, 11, 26, 5, 0).getTime()   // a Saturday
  assert.equal(nextRun('06:00', 'sat', from), new Date(2026, 11, 26, 6, 0).getTime()); assert.equal(nextRun('05:00', 'sat', from), new Date(2027, 0, 2, 5, 0).getTime()); assert.equal(nextRun('04:00', 'sun,mon', from), new Date(2026, 11, 27, 4, 0).getTime())
})
test('server log: levels, split writes, new file at each start', () => {
  assert.deepEqual({ ...parseLogLine('{"t":"log","time":"00:00:01","lvl":"warn","src":"6M","msg":"été"}'), at: 0 }, { at: 0, level: 'warn', source: '6M', text: 'été' }); assert.equal(parseLogLine('plain')!.text, 'plain'); assert.equal(parseLogLine(' '), null)
  const t = temp(), f = join(t.dir, 'l.log'), got: string[] = [], tail = new LogTail(() => f, (l) => got.push(l)); tail.poll(); writeFileSync(f, 'one\ntw'); tail.poll(); appendFileSync(f, 'o\n'); tail.poll(); assert.deepEqual(got, ['one', 'two'])
  writeFileSync(f, 'NEW first\nlonger than before\n'); tail.poll(); assert.deepEqual(got.slice(2), ['NEW first', 'longer than before']); t.clean()
})
test('recipes stay inside their folder', () => {
  const r = (s: string) => () => parseRecipe(`name: x\nsteps:\n  - ${s}`)
  for (const s of ['{ do: remove, path: "../x" }', '{ do: remove, path: "C:/x" }', '{ do: write, path: "/etc/x", text: a }', '{ do: download, url: "http://a.b/c.zip", sha256: "' + 'a'.repeat(64) + '", to: r }', '{ do: download, url: "https://a.b/c.zip", to: r }', '{ do: run, command: calc }']) assert.throws(r(s), /Recipe problem/, s)
  assert.ok(r('{ do: remove, path: "resources/[zex]" }')())
})
test('net codes: only the newest is shown, old ones are forgotten, and lasting identifiers stay', () => {
  const db = new Db(':memory:'), m = new Moderation(db, new Logs(db), new SettingsStore(db)), now = Date.now(), H = 3600_000, see = (net: string, ago: number, who = 'aa') => m.identify('Ann', parseIdentifiers([`license:${who}`, `net:${net}`]), now - ago)
  see('one', 90 * H); see('two', 25 * H); const id = see('three', 23 * H); see('four', H); see('home', 50 * H, 'bb'); const net = () => db.all("SELECT value FROM player_identifiers WHERE type='net' ORDER BY id").map((r) => r.value)
  assert.deepEqual(m.dossier(id).identifiers.map((i: any) => i.value).sort(), ['aa', 'four']); assert.equal(m.pruneNet(now), 3); assert.deepEqual(net(), ['three', 'four']); assert.equal(db.all("SELECT 1 FROM player_identifiers WHERE type='license'").length, 2)
  const b = m.ban(SYSTEM, { playerId: id, reason: 'x', durationSeconds: 3600 }); assert.equal(m.sameConnectionAsBanned(parseIdentifiers(['net:three']), 999)[0]!.public_id, b.public_id, 'still warned within a day'); db.close()
})
test('player logs written before the search was widened keep their script and can be found', () => {
  const dir = join(import.meta.dirname, '..', 'migrations'), d = new DatabaseSync(':memory:'), run = (f: string) => d.exec(readFileSync(join(dir, f), 'utf8')); run('003_player_logs.sql')
  const add = d.prepare('INSERT INTO player_logs(at,resource,category,message,metadata) VALUES (1,?,?,?,?)'); add.run('my_core', 'money.add', 'one', '{"resource":"shop","amount":77}'); add.run('my_core', 'player.login', 'two', null); add.run('x', 'y', 'three', '{"resource":5}')
  run('004_player_logs_search.sql'); assert.deepEqual(d.prepare('SELECT script FROM player_logs ORDER BY id').all().map((r: any) => r.script), ['shop', 'my_core', 'x'])
  const find = (q: string) => d.prepare('SELECT rowid AS id FROM player_logs_fts WHERE player_logs_fts MATCH ?').all(q).map((r: any) => r.id); assert.deepEqual(find('"77"'), [1]); d.exec('DELETE FROM player_logs WHERE id=1'); assert.deepEqual(find('"77"'), []); d.exec("INSERT INTO player_logs_fts(player_logs_fts, rank) VALUES ('integrity-check', 1)"); d.close()
})
test('the program, the resource and the README show the same version', () => {
  const read = (p: string) => readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8'), v = JSON.parse(read('package.json')).version
  assert.ok(read('resource/watchtower/fxmanifest.lua').includes(`version '${v}'`)); assert.ok(read('resource/watchtower/shared/rules.lua').includes(`version = '${v}'`)); assert.ok(read('README.md').includes(`Version ${v} `))
})
