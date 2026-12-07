import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rankCandidates } from './rank-contract-overlap.mjs'

const entry = name => ({ file: 'tests/application/example.test.ts', name, location: null })
const key = name => JSON.stringify([entry(name).file, name, null])
const mutant = (line, killers, status = 'Killed', covered = killers) => ({
  file: 'src/example.ts', location: { start: { line, column: 1 }, end: { line, column: 2 } },
  mutator: 'BooleanLiteral', replacement: 'false', status,
  killedBy: killers.map(key), coveredBy: covered.map(key),
})
test('never proposes removing both tests that share their last mutant kill', () => {
  const result = rankCandidates([{ tests: ['a', 'b', 'c'].map(entry),
    mutants: [mutant(1, ['a', 'b']), mutant(2, ['c'])] }])
  assert.equal(result.candidateCount, 1)
  assert.equal(result.candidates[0].name, 'a')
  assert.equal(result.attributedKilledMutants, 2)
})
test('retains unobserved cases and cases with uncertain timeouts', () => {
  const result = rankCandidates([{ tests: ['a', 'b', 'c', 'd'].map(entry),
    mutants: [mutant(1, ['a', 'b']), mutant(2, [], 'Timeout', ['a']), mutant(3, ['b'])] }])
  assert.equal(result.candidateCount, 0)
  assert.equal(result.casesWithoutObservedKills, 2)
  assert.equal(result.timeoutMutants, 1)
})
test('combines evidence across scopes before ranking', () => {
  const tests = ['a', 'b'].map(entry)
  const result = rankCandidates([{ tests, mutants: [mutant(1, ['a', 'b'])] },
    { tests, mutants: [mutant(2, ['a'])] }])
  assert.deepEqual(result.candidates.map(candidate => candidate.name), ['b'])
})
test('reports missing attribution and rejects duplicate mutant identities', () => {
  const tests = [entry('a')]
  const missing = mutant(1, [])
  assert.equal(rankCandidates([{ tests, mutants: [missing] }]).unattributedKilledMutants, 1)
  assert.throws(() => rankCandidates([{ tests, mutants: [missing, missing] }]), /Duplicate mutant identity/)
})
