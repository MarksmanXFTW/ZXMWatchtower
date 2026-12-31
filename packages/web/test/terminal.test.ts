// Watchtower by marksmanx
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ansi, groupOf, pieces, plain, searcher, type TermLine } from '../src/terminal.ts'
const E = '\u001b[', res = new Set(['zex_fuel']), line = (text: string, o: Partial<TermLine> = {}): TermLine => ({ seq: 1, at: 0, level: 'info', source: 'server', text, ...o })
test('ANSI: basic, bright, bold, reset, 256 colours, true colour, and codes that are not colours', () => {
  assert.deepEqual(ansi(`a${E}31mb${E}1mc${E}0md`), [{ text: 'a' }, { text: 'b', fg: 'var(--ansi-red)' }, { text: 'c', fg: 'var(--ansi-red)', bold: true }, { text: 'd' }])
  assert.equal(ansi(`${E}92mx`)[0]!.fg, 'var(--ansi-green)'); assert.equal(ansi(`${E}38;5;213mx`)[0]!.fg, 'rgb(255 135 255)'); assert.deepEqual(ansi(`${E}38;2;1;2;999;4mx`)[0], { text: 'x', fg: 'rgb(1 2 255)', under: true }); assert.equal(ansi(`${E}44mx`)[0]!.bg, 'var(--ansi-blue)'); assert.equal(ansi(`${E}mx`)[0]!.fg, undefined)
  assert.equal(plain(`${E}2K${E}1;1Hhi\u001b]0;title\u0007 ^1red^7 there`), 'hi red there')
})
test('meaning: tags, known resources, files, identifiers, links', () => {
  const k = (t: string) => pieces(t, res).filter((p) => p.kind).map((p) => [p.kind, p.text])
  assert.deepEqual(k('[WARN] [zex_fuel] [other] low at 21:14:07'), [['warn', '[WARN]'], ['res', '[zex_fuel]'], ['time', '21:14:07']]); assert.deepEqual(k('@zex_fuel/server/main.lua:118: license:4f1c https://a.b/c'), [['file', '@zex_fuel/server/main.lua:118'], ['id', 'license:4f1c'], ['url', 'https://a.b/c']])
})
test('search marks matches across colours, and never changes the text', () => {
  const t = `one ${E}32mtwo${E}0m [zex_fuel] three`, p = pieces(t, res, searcher('wo [zex', false).re); assert.equal(p.filter((x) => x.hit).map((x) => x.text).join(''), 'wo [zex'); assert.equal(p.map((x) => x.text).join(''), plain(t))
  assert.equal(searcher('(', false).error, undefined); assert.ok(searcher('(', true).error); assert.equal(pieces('abc', res, searcher('x*', true).re).some((x) => x.hit), false)
})
test('groups', () => {
  assert.equal(groupOf(line('    @zex_fuel/a.lua:3: in function'), res), 'error'); assert.equal(groupOf(line('[WARN] x'), res), 'warn'); assert.equal(groupOf(line('[CHAT] a: [ERRORS] lol'), res), 'chat'); assert.equal(groupOf(line('ready', { source: 'zex_fuel' }), res), 'script'); assert.equal(groupOf(line('ready'), res), 'system')
})
