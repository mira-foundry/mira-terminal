// The window saving its folders must not drop a folder another program added to the file since the window last read it
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeFolders } from '../src/main/folderlist.ts'

const f = (id, name = id, open = true) => ({ id, name, open })

test('a folder added on disk that the window was never given is kept, after the window\'s own', () => {
  const out = mergeFolders([f('a'), f('b')], [f('a'), f('b'), f('ext', 'From outside', false)], new Set(['a', 'b']))
  assert.deepEqual(out, [f('a'), f('b'), f('ext', 'From outside', false)])
})

test('a folder the window knew and left out is removed', () => {
  const out = mergeFolders([f('a')], [f('a'), f('b')], new Set(['a', 'b']))
  assert.deepEqual(out, [f('a')])
})

test('the window\'s order, names and open state win for the folders it has', () => {
  const out = mergeFolders([f('b', 'Renamed', false), f('a')], [f('a'), f('b')], new Set(['a', 'b']))
  assert.deepEqual(out, [f('b', 'Renamed', false), f('a')])
})

test('a folder the window just made is written, and one from outside is still kept', () => {
  const out = mergeFolders([f('a'), f('new')], [f('a'), f('ext')], new Set(['a']))
  assert.deepEqual(out, [f('a'), f('new'), f('ext')])
})

test('a folder removed in the window while another was added outside : one goes, the other stays', () => {
  const out = mergeFolders([f('a')], [f('a'), f('b'), f('ext')], new Set(['a', 'b']))
  assert.deepEqual(out, [f('a'), f('ext')])
})

test('a folder on both sides is written once', () => {
  const out = mergeFolders([f('a')], [f('a')], new Set())
  assert.deepEqual(out, [f('a')])
})
