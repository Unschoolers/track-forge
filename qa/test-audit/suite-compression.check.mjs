import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inventory, select, traceFiles, recoverSelection, traceDifferences } from './suite-compression.mjs'

function fixture(title, ranges, options = {}) {
  return { file: 'tests/domain/example.test.ts', title, name: title, start: 0, end: 1,
    ranges: new Set(ranges), oracles: new Set(['expect(result).toBe(true)']), eligible: true, ...options }
}

test('joint elimination never removes the last owner of a trace feature', () => {
  const cases = [fixture('a', ['a', 'b']), fixture('b', ['a', 'b']), fixture('c', ['c'])]
  const selected = select(cases, 100)
  assert.equal(selected.length, 1)
  assert.notEqual(selected[0].title, 'c')
})

test('unobserved and protected cases stay; a protected case may cover a duplicate', () => {
  const cases = [fixture('protected', ['a'], { eligible: false }), fixture('duplicate', ['a']), fixture('unobserved', [])]
  assert.deepEqual(select(cases, 100).map(test => test.title), ['duplicate'])
})

test('preserves coverage within every file, even when another file covers the same range', () => {
  const cases = [fixture('a', ['a']), fixture('b', ['a'], { file: 'tests/domain/other.test.ts' })]
  assert.deepEqual(select(cases, 100), [])
})

test('obeys the actual deletion cap and keeps at least one representative', () => {
  const cases = Array.from({ length: 120 }, (_, i) => fixture('case-' + i, ['a']))
  assert.equal(select(cases, 100).length, 100)
  assert.equal(select(cases, Infinity).length, 119)
})

test('keeps all same-name parameterized cases with distinct identities', () => {
  const row = { fullName: 'invalid replay 0', title: 'invalid replay 0', status: 'passed' }
  const report = { success: true, testResults: [{ name: process.cwd() + '/tests/domain/example.test.ts', assertionResults: [row, row, { ...row, status: 'pending' }] }] }
  const cases = [...inventory(report).values()]
  assert.equal(cases.length, 3)
  assert.equal(new Set(cases.map(item => item.id)).size, 3)
  assert.deepEqual(cases.map(item => item.status), ['passed', 'passed', 'pending'])
})

test('discovers trace archives both at the root and inside an artifact directory prefix', t => {
  const root = mkdtempSync(join(tmpdir(), 'compression-traces-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'baseline-traces'))
  writeFileSync(join(root, 'a.json.gz'), '')
  writeFileSync(join(root, 'baseline-traces', 'b.json.gz'), '')
  writeFileSync(join(root, 'manifest.json'), '{}')
  assert.deepEqual(traceFiles(root), ['a.json.gz', join('baseline-traces', 'b.json.gz')])
})

test('restores every deletion in files with lost features and reports unchanged-file discrepancies', () => {
  const selected = [
    { file: 'tests/a.test.ts', title: 'one' },
    { file: 'tests/a.test.ts', title: 'two' },
    { file: 'tests/b.test.ts', title: 'three' },
  ]
  const recovered = recoverSelection(selected, [
    { file: 'tests/a.test.ts', range: 'x' },
    { file: 'tests/c.test.ts', range: 'y' },
  ])
  assert.deepEqual(recovered.restored, selected.slice(0, 2))
  assert.deepEqual(recovered.remaining, selected.slice(2))
  assert.deepEqual(recovered.unexplained, ['tests/c.test.ts'])
})

test('identifies trace differences between unchanged control executions by file', () => {
  const before = new Map([['a', new Set(['x', 'y'])], ['b', new Set(['z'])]])
  const after = new Map([['a', new Set(['x', 'new'])], ['b', new Set(['z'])]])
  assert.deepEqual(traceDifferences(before, after), [{ file: 'a', range: 'y' }])
  assert.deepEqual(traceDifferences(after, before), [{ file: 'a', range: 'new' }])
})
