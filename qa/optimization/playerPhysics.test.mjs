import test from 'node:test'
import assert from 'node:assert/strict'
import { createPlayerPhysicsResolver } from './playerPhysics.mjs'
import { SimulationPool } from './pool.mjs'
import { selectScenarios } from './scenarios.mjs'

test('stock and sensitivity trials do not require garage code from an older baseline', async () => {
  let loads = 0
  const resolve = createPlayerPhysicsResolver(
    async () => { loads++; throw new Error('garage module is absent') },
    (car, attribute, delta) => ({ car, attribute, delta }),
  )
  assert.equal(await resolve({ car: 'red' }), undefined)
  assert.deepEqual(await resolve({ car: 'red', playerPerturbation: { attribute: 'braking', delta: -1 } }),
    { car: 'red', attribute: 'braking', delta: -1 })
  assert.equal(loads, 0)
})

test('garage trials load the actual tuning module once and propagate load failures', async () => {
  let loads = 0
  const resolve = createPlayerPhysicsResolver(async () => {
    loads++
    return { resolvePlayerTuning: (car, tuning) => ({ car, tuning }) }
  }, () => { throw new Error('unexpected sensitivity trial') })
  const tuning = { revision: 'garage-v1' }
  assert.deepEqual(await resolve({ car: 'blue', playerTuning: tuning }), { car: 'blue', tuning })
  assert.deepEqual(await resolve({ car: 'red', playerTuning: tuning }), { car: 'red', tuning })
  assert.equal(loads, 1)

  const unavailable = createPlayerPhysicsResolver(async () => { throw new Error('missing garage module') }, () => {})
  await assert.rejects(unavailable({ car: 'red', playerTuning: tuning }), /missing garage module/)
})

test('the real simulator applies a garage build while keeping stock trials available', async () => {
  const pool = new SimulationPool({ workers: 1, scenarios: selectScenarios(['pine-hairpins']), physicsRevision: 'test' })
  try {
    await pool.start()
    const task = {
      car: 'red', playerCar: 'red', focusRole: 'player', scenarioId: 'pine-hairpins',
      seed: 1, mode: 'solo', difficulty: 'hard', policyKind: 'driving', candidateId: 'stock', changes: {},
    }
    const stock = await pool.submit(task)
    const tuned = await pool.submit({ ...task, candidateId: 'garage', playerTuning: {
      revision: 'garage-v2', allocation: { speed: 10, acceleration: 10, handling: 6, braking: 3, offroad: 1 },
    } })
    assert.equal(stock.rows[0]?.stopped_reason, 'finished')
    assert.equal(tuned.rows[0]?.stopped_reason, 'finished')
    assert.notEqual(stock.rows[0]?.finished_seconds, tuned.rows[0]?.finished_seconds)
  } finally {
    await pool.close()
  }
})
