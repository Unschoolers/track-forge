import { test } from 'node:test'
import assert from 'node:assert/strict'
import { balanceGroups, compareGroup, repeatedIssues, setupEffects, trialSummary } from '../balance-report.mjs'
import { balanceArgs, raceScenario } from '../balance-runner.mjs'
import { DEFAULT_CARS } from '../../optimization/candidates.mjs'

function sector(gate, seconds) {
  return { lap: 0, gate, seconds, iceSeconds: 0, grassSeconds: 0, brakingSeconds: 0, recoveries: 0 }
}

function run(car, times, clean = true) {
  return { car, clean, seconds: times.reduce((total, t) => total + t), sectors: times.map((t, i) => sector(i + 1, t)) }
}

test('balance seed is explicit and CLI refuses silently ignored options', () => {
  assert.deepEqual(balanceArgs(['--json', 'a', 'b', '--seed', '0']), { files: ['a', 'b'], seed: 0 })
  assert.equal(balanceArgs(['a']).seed, 1)
  for (const input of [[], ['--json'], ['a', '--car', 'green'], ['a', '--seed'], ['a', '--seed', '4294967296']]) {
    assert.throws(() => balanceArgs(input))
  }
})

test('unique builds are independent of allocation key order and keep revision identity', () => {
  const allocation = { speed: 9, acceleration: 8, handling: 5, braking: 1, offroad: 2 }
  const v5 = { revision: 'garage-v5', allocation }
  const reversed = { revision: 'garage-v5', allocation: Object.fromEntries(Object.entries(allocation).reverse()) }
  const groups = balanceGroups([null, v5, reversed, { ...v5, revision: 'garage-v4' }].map(playerTuning => ({ playerTuning })))
  assert.deepEqual(groups.map(group => group.id), ['solo-ai', 'traffic-ai', 'factory', 'garage-v5/9/8/5/1/2', 'garage-v4/9/8/5/1/2'])
  assert.equal(groups[2].options.playerPerturbation.delta, 0)
  const extra = { ...v5, allocation: { ...allocation, boost: 1 } }
  assert.throws(() => balanceGroups([extra, v5].map(playerTuning => ({ playerTuning }))), /Invalid recorded garage build/)
})

test('sector losses use the fastest complete clean run, with sample differences at the same gate', () => {
  const skipped = run('green', [1, 1], false)
  const best = run('blue', [5, 3])
  const slower = run('red', [4, 6])
  slower.sectors[1].iceSeconds = 2
  const report = compareGroup('recorded', [skipped, best, slower])
  assert.equal(report.reference.car, 'blue')
  assert.equal(report.runs[0].gapSeconds, null)
  assert.equal(report.runs[2].gapSeconds, 2)
  assert.deepEqual(report.runs[2].losses, [{ lap: 0, gate: 2, lossSeconds: 3, iceDelta: 2, grassDelta: 0, brakingDelta: 0 }])
  assert.equal(compareGroup('test', [best, skipped]).reference, null)
  assert.equal(compareGroup('test', [best, best]).reference, null)
})

test('timeouts, incomplete timing, errors and a recovery by any rival disqualify a traffic run', () => {
  const focus = { car_type: 'green', vehicle_id: 'player', finished_seconds: 3, stopped_reason: 'finished', recoveries: 0 }
  const rival = { ...focus, vehicle_id: 'ai-1', car_type: 'red' }
  const sectors = [sector(1, 1), sector(2, 2)]
  const summary = (changes = {}) => trialSummary({
    rows: [focus, rival], focusVehicleId: 'player', sectors, events: [], ...changes,
  }, { car: 'green' }, sectors)
  assert.equal(summary().clean, true)
  assert.equal(summary({ rows: [focus, { ...rival, recoveries: 1 }] }).clean, false)
  assert.equal(summary({ rows: [focus, { ...rival, finished_seconds: null }] }).clean, false)
  assert.equal(summary({ sectors: [sector(1, 3)] }).clean, false)
  assert.equal(summary({ sectors: [sector(1, 1), sector(2, 3)] }).clean, false)
  assert.equal(summary({ sectors: [sector(1, 1), sector(3, 2)] }).clean, false)
  const invalid = summary({ events: [{ severity: 'error', code: 'path-jump', path_index: 142 }] })
  assert.equal(invalid.clean, false)
  assert.equal(invalid.issues[0].pathIndex, 142)
})

test('same-car setup gain requires clean automated controls for both trials', () => {
  const gains = setupEffects([
    { id: 'factory', runs: DEFAULT_CARS.map(car => run(car, [8], car !== 'red')) },
    { id: 'setup', playerTuning: {}, runs: DEFAULT_CARS.map(car => run(car, [7], car !== 'blue')) },
  ])
  assert.deepEqual(Object.fromEntries(gains.map(r => [r.car, r.gainSeconds])), { red: null, green: 1, blue: null, yellow: 1 })
})

test('a single trial cannot inflate recurring road issues or hide rival involvement', () => {
  const jump = { code: 'path-jump', pathIndex: 975, vehicle: 'ai-1' }
  const run = { issues: [jump, jump], field: [{ id: 'ai-1', car: 'green' }] }
  assert.deepEqual(repeatedIssues([{ runs: [run] }]), [])
  const second = { issues: [{ ...jump, pathIndex: 976 }], field: [{ id: 'ai-1', car: 'yellow' }] }
  assert.deepEqual(repeatedIssues([{ runs: [run, second] }]), [
    { code: 'path-jump', from: 950, to: 999, runs: 2, cars: ['green', 'yellow'] },
  ])
})

test('matched simulations use one fixed grid and budget while preserving the authored start', () => {
  const course = { fingerprint: 'road', track: { start: { ratio: 0.3, reversed: true } }, laps: 2,
    recordings: [{ seconds: 80.2 }, { seconds: 72 }] }
  assert.deepEqual(raceScenario(course), { id: 'road', track: course.track, laps: 2, startRatio: 0.3,
    reverse: true, gridPositions: [0, 1, 2, 3], seconds: 161 })
  assert.equal(raceScenario({ ...course, recordings: [{ seconds: 332 }] }).seconds, 600)
})
