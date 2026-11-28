import { test } from 'node:test'
import assert from 'node:assert/strict'
import { playerLapTasks, summarizePlayerLaps } from './playerLaps.mjs'

test('each player lap has a matched stock player baseline and separate holdouts', () => {
  const tasks = playerLapTasks([{ id: 'a' }], [{ id: 'b' }], 7)
  assert.equal(tasks.length, 88)
  assert.equal(tasks.filter(t => t.playerPerturbation.delta === 0).length, 8)
  assert.ok(tasks.every(t => t.seed === 7 && t.mode === 'solo'))
  const rows = tasks.map(task => ({ ...task, perturbation: task.playerPerturbation,
    status: 'finished', seconds: task.playerPerturbation.delta === 0 ? 100 : 95,
    recoveries: 0, fingerprint: task.scenarioId, nonRecoveryErrors: [] }))
  const report = summarizePlayerLaps(rows)
  assert.equal(report.coverage.eligibleComparisons, 80)
  assert.ok(report.effects.every(effect => Math.abs(effect.meanGainPercent - 5) < 1e-9))
  const broken = rows.map(row => row.scenarioId === 'a' && row.car === 'red' &&
    row.perturbation.attribute === 'speed' && row.perturbation.delta === 0.1
      ? { ...row, recoveries: 1 } : row)
  const result = summarizePlayerLaps(broken)
  assert.equal(result.coverage.eligibleComparisons, 79)
  assert.equal(result.effects.find(effect => effect.group === 'calibration' && effect.car === 'red' &&
    effect.attribute === 'speed' && effect.delta === 0.1).meanGainPercent, null)
  const invalidBaseline = rows.map(row => row.scenarioId === 'a' && row.car === 'red' &&
    row.perturbation.delta === 0 ? { ...row, nonRecoveryErrors: ['path-jump'] } : row)
  assert.equal(summarizePlayerLaps(invalidBaseline).coverage.eligibleComparisons, 70)
  assert.throws(() => summarizePlayerLaps(rows.map(({ nonRecoveryErrors, ...row }) => row)), /Missing error evidence/)
  assert.throws(() => summarizePlayerLaps(rows.slice(1)), /Missing matched baseline/)
  assert.throws(() => summarizePlayerLaps([...rows, rows[0]]), /Duplicate/)
})
