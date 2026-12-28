import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expandEditorCases } from './editor-matrix.mjs'

test('expands editor combinations in axis and choice order while preserving other fields', () => {
  const entry = {
    id: 'swipe', input: ['touch', 'mouse'], size: ['portrait', 'phone'],
    quality: 'high', surface: ['street', 'ice'], editor: ['grass', 'desert'],
  }
  const expanded = expandEditorCases([entry])
  assert.equal(expanded.length, 16)
  assert.deepEqual(expanded.slice(0, 4).map(({ id }) => id), [
    'swipe-grass-street-portrait-touch',
    'swipe-grass-street-portrait-mouse',
    'swipe-grass-street-phone-touch',
    'swipe-grass-street-phone-mouse',
  ])
  assert.deepEqual(expanded.at(-1), {
    id: 'swipe-desert-ice-phone-mouse', editor: 'desert', surface: 'ice', size: 'phone', input: 'mouse', quality: 'high',
  })
  assert.deepEqual(entry.editor, ['grass', 'desert'])
})

test('preserves nonmatrix entries and only suffixes array axes', () => {
  const race = { id: 'race', track: 'Greenway GP' }
  const editor = { id: 'editor', editor: 'grass', size: 'portrait' }
  const expanded = expandEditorCases([race, { ...editor, surface: ['ice'] }, editor])
  assert.equal(expanded[0], race)
  assert.deepEqual(expanded[1], { ...editor, id: 'editor-ice', surface: 'ice' })
  assert.equal(expanded[2], editor)
  const invalidRace = { ...race, size: ['portrait'] }
  assert.equal(expandEditorCases([invalidRace])[0], invalidRace)
})

test('rejects invalid, empty and duplicate choices before expanding', () => {
  const entry = { id: 'editor', editor: 'grass' }
  assert.throws(() => expandEditorCases([{ ...entry, editor: [] }]), /at least one editor choice/)
  assert.throws(() => expandEditorCases([{ ...entry, surface: ['ice', 3] }]), /Invalid editor matrix choice/)
  assert.throws(() => expandEditorCases([{ ...entry, input: [' '] }]), /Invalid editor matrix choice/)
  assert.throws(() => expandEditorCases([{ ...entry, size: ['phone', 'Phone'] }]), /Duplicate editor matrix choice/)
  assert.throws(() => expandEditorCases([{ ...entry, id: 3, editor: ['grass'] }]), /string id/)
})

test('accepts 96 cases per matrix and rejects a larger Cartesian product', () => {
  const entry = {
    id: 'editor', editor: ['grass', 'desert', 'cityscape', 'kids-room'],
    surface: ['street', 'ice', 'dirt', 'mixed'], size: ['portrait', 'phone', 'hd'], input: ['touch', 'mouse'],
  }
  const expanded = expandEditorCases([entry])
  assert.equal(expanded.length, 96)
  assert.equal(new Set(expanded.map(({ id }) => id)).size, 96)
  assert.throws(() => expandEditorCases([{ ...entry, size: [...entry.size, 'extra'] }]), /exceeds 96 cases/)
})
