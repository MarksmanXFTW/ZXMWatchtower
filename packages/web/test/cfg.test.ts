// Watchtower by marksmanx
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { colour, indent } from '../src/cfg.ts'

const show = (l: string) => colour(l).filter(([k]) => k !== 'plain').map(([k, t]) => `${k}:${t}`)
test('config colours follow what each word does', () => {
  assert.deepEqual(show('# a "comment" 1'), ['comment:# a "comment" 1']); assert.deepEqual(show('sv_hostname "My City #1" # name'), ['cmd:sv_hostname', 'text:"My City #1"', 'comment:# name'])
  assert.deepEqual(show('endpoint_add_tcp "127.0.0.1:30120"'), ['cmd:endpoint_add_tcp', 'text:"', 'value:127.0.0.1:30120', 'text:"']); assert.deepEqual(show('set sv_annuaire false'), ['cmd:set', 'key:sv_annuaire', 'value:false']); assert.deepEqual(show('sv_maxclients 32'), ['key:sv_maxclients', 'value:32'])
  assert.deepEqual(show('set 6m_x "never closed'), ['cmd:set', 'key:6m_x', 'text:"never closed']); assert.deepEqual(show('set a "'), ['cmd:set', 'key:a', 'text:"']); assert.deepEqual(show('ensure chat // why'), ['cmd:ensure', 'key:chat', 'comment:// why'])
  for (const l of ['', '  ', 'set a "" b"c"', '\tset  x\t"1" ', 'http://x#y "']) assert.equal(colour(l).map(([, t]) => t).join(''), l, 'no letter is lost')
})
test('indenting covers every touched line and leaves empty ones alone', () => {
  const t = 'a\n\nb\nc', r = indent(t, 0, 4, false); assert.equal(t.slice(0, r.start) + r.put + t.slice(r.end), '  a\n\n  b\nc'); const back = '  a\n b\n\tc\nd', o = indent(back, 0, back.length, true); assert.equal(o.put, 'a\nb\nc\nd')
  const n = indent('a\nb', 0, 2, false); assert.equal(n.put, '  a', 'a selection that ends at the start of a line does not touch it')
})
