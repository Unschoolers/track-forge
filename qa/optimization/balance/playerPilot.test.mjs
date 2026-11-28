import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_CARS } from '../candidates.mjs'
import { tunePlayerPilots } from './playerPilot.mjs'

test('pilot tuning uses equal per-build budgets and never selects with holdout results', async () => {
  const profile = { hardCornerTargetBonus: 0.3, hardLookAheadSamples: 10,
    hardSteerGain: 2.5, hardReaction: 10, hardCornerReserve: 0.05, hardEdgeAvoidanceScale: 0.5 }
  const calls = []
  function result(task, seconds) {
    return { focusVehicleId: 'v', events: [], rows: [{ vehicle_id: 'v', car_type: task.car,
      finished_seconds: seconds, recoveries: 0, offroad_seconds: 0, track_fingerprint: task.scenarioId,
      scenario_id: task.scenarioId, seed: 1, mode: 'solo', difficulty: 'hard', start_ratio: 0,
      reversed: false, laps_requested: 1, physics_revision: 'test', driver_car: task.car,
      tuned_car: task.car, focus_role: 'player', policy_kind: 'driving' }] }
  }
  const pool = { baselineProfiles: Object.fromEntries(DEFAULT_CARS.map(car => [car, profile])),
    async submit(task) {
      calls.push(task)
      const first = task.candidateId.endsWith('-1')
      return result(task, task.group === 'holdout' ? (first ? 44 : 37) : (first ? 38 : 39))
    } }
  const baselines = DEFAULT_CARS.flatMap(car => [0, 0.1].flatMap(delta =>
    ['calibration', 'holdout'].map(group => {
      const task = { car, playerPerturbation: { attribute: 'speed', delta }, group,
        candidateId: `base-${car}-${delta}`, scenarioId: group }
      return { task, result: result(task, 40) }
    })))
  const report = await tunePlayerPilots({ pool, baselines, trials: 2 })
  assert.equal(report.attemptedPerBuild, 2)
  assert.equal(report.builds.length, 8)
  assert.equal(calls.filter(task => task.group === 'calibration').length, 16)
  assert.equal(calls.filter(task => task.group === 'holdout').length, 8)
  assert.ok(report.builds.every(build => build.selected.id.endsWith('-1') && !build.holdout.eligible))
  assert.ok(calls.filter(task => task.group === 'holdout').every(task => task.candidateId.endsWith('-1')))
  assert.equal(report.selectedRecords.length, 16)
})
