import test from 'node:test'
import assert from 'node:assert/strict'
import { SimulationPool } from './pool.mjs'
import { STUDY_SCENARIOS } from './scenarios.mjs'
import { createTrialSectorCapture } from './trialSectors.mjs'

function step(start, end, vehicle, events = []) {
  const player = { id: 'player', ...vehicle }
  return {
    previous: { elapsed: start },
    result: { state: { elapsed: end, vehicles: [player] }, events },
  }
}

test('captures fractional gate boundaries, recoveries, and multi-lap labels', () => {
  const capture = createTrialSectorCapture()
  const first = step(0, 1 / 60, { braking: true, currentSurface: 'grass' }, [
    { type: 'gate-crossed', vehicleId: 'player', lap: 0, gate: 1, time: 0.01 },
    { type: 'vehicle-recovered', vehicleId: 'player', reason: 'off-road' },
  ])
  capture.observeStep(first.previous, first.result)

  const second = step(1 / 60, 2 / 60, { braking: false, currentSurface: 'ice' }, [
    { type: 'gate-crossed', vehicleId: 'player', lap: 1, gate: 1, time: 0.03 },
  ])
  capture.observeStep(second.previous, second.result)

  assert.deepEqual(capture.sectors, [
    { lap: 0, gate: 1, seconds: 0.01, brakingSeconds: 0.01, grassSeconds: 0.01, iceSeconds: 0, recoveries: 0 },
    { lap: 1, gate: 1, seconds: 0.03 - 0.01, brakingSeconds: 1 / 60 - 0.01, grassSeconds: 1 / 60 - 0.01, iceSeconds: 0.03 - 1 / 60, recoveries: 1 },
  ])
})

test('counts an endpoint recovery once when the gate shares its tick', () => {
  const capture = createTrialSectorCapture()
  const crossing = step(0, 1 / 60, { braking: false, currentSurface: 'street' }, [
    { type: 'gate-crossed', vehicleId: 'player', lap: 0, gate: 1, time: 1 / 60 },
    { type: 'vehicle-recovered', vehicleId: 'player', reason: 'water' },
  ])
  capture.observeStep(crossing.previous, crossing.result)
  assert.equal(capture.sectors[0].recoveries, 1)
})

test('omits incomplete sectors and ignores events for other vehicles', () => {
  const capture = createTrialSectorCapture()
  const incomplete = step(0, 1 / 60, { braking: true, currentSurface: 'ice' }, [
    { type: 'gate-crossed', vehicleId: 'ai-1', lap: 0, gate: 1, time: 1 / 60 },
  ])
  capture.observeStep(incomplete.previous, incomplete.result)
  assert.deepEqual(capture.sectors, [])
})

test('the production simulator yields identical times and events with gate capture enabled', async () => {
  const [scenario] = STUDY_SCENARIOS
  const pool = new SimulationPool({ workers: 1, scenarios: [scenario], physicsRevision: 'test' })
  try {
    await pool.start()
    const task = { scenarioId: scenario.id, candidateId: 'sector-test', seed: 1, car: 'green',
      mode: 'solo', difficulty: 'hard' }
    const plain = await pool.submit(task)
    const observed = await pool.submit({ ...task, captureSectors: true })
    assert.equal('sectors' in plain, false)
    assert.deepEqual(observed.rows, plain.rows)
    assert.deepEqual(observed.events, plain.events)
    assert.ok(observed.sectors.length >= 1)
    const total = observed.sectors.reduce((sum, item) => sum + item.seconds, 0)
    assert.ok(Math.abs(total - plain.rows[0].finished_seconds) < 1e-6)
  } finally {
    await pool.close()
  }
})
