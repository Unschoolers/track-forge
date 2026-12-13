import assert from 'node:assert/strict'
import test from 'node:test'
import { drivingCasesForScenario } from './scenarios.mjs'

test('driving trials retain canonical car order, paired modes and scenario metadata', () => {
  const trials = drivingCasesForScenario('hairpin-matrix-reverse', 'normal', 4331)
  assert.deepEqual(trials.map(({ car, mode }) => [car, mode]), [
    ['red', 'solo'], ['red', 'traffic'],
    ['green', 'solo'], ['green', 'traffic'],
    ['blue', 'solo'], ['blue', 'traffic'],
    ['yellow', 'solo'], ['yellow', 'traffic'],
  ])
  for (const { scenarioId, difficulty, seed, policyKind } of trials) {
    assert.deepEqual({ scenarioId, difficulty, seed, policyKind }, {
      scenarioId: 'hairpin-matrix-reverse', difficulty: 'normal', seed: 4331, policyKind: 'driving',
    })
  }
})
