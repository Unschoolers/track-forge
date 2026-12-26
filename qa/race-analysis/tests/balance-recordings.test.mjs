import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readBalanceRecordings } from '../balance-recordings.mjs'
import { trackFingerprint } from '../summary.mjs'

const TICK_SECONDS = 1 / 60
const FIRST_SPLIT = 0.0734567
const PLAYER_TIME = 0.1278912
const RIVAL_TIME = 0.1627
const GRID = [2, 3, 0, 1]

const timestamp = tick => ({ tick, t: Math.round(tick * TICK_SECONDS * 1000) / 1000 })
const raceEvent = (tick, event) => ({ ...timestamp(tick), event })
const gateEvent = split => raceEvent(Math.ceil(split.time / TICK_SECONDS), { type: 'gate-crossed', vehicleId: 'player', ...split })
const incident = (tick, type, vehicleId = 'player') => raceEvent(tick, { type, vehicleId })

function fixture({ car = 'red', laps = 1, finishGate = 2, playerTuning } = {}) {
  const track = {
    name: 'Circuit', routeKind: 'circuit', start: { ratio: 0, reversed: false }, recoveryCheckpoints: [0.5],
    points: [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 30 }, { x: 0, y: 30 }],
    terrain: { cellSize: 32, cells: [{ kind: 'hill', column: 0, row: 1 }] },
  }
  const splits = Array.from({ length: laps }).flatMap((_, lap) => {
    const offset = lap * PLAYER_TIME
    const times = finishGate === 1 ? [PLAYER_TIME] : [FIRST_SPLIT, PLAYER_TIME]
    return times.map((time, index) => ({ lap, gate: index + 1, time: offset + time }))
  })
  const playerTime = splits.at(-1).time
  const finishTick = Math.ceil(playerTime / TICK_SECONDS)
  const frames = [...new Set([
    ...Array.from({ length: Math.floor(finishTick / 3) + 1 }, (_, n) => n * 3), finishTick, finishTick + 3,
  ])].map(tick => ({
    ...timestamp(tick),
    vehicles: [
      { id: 'player', car, player: true, speed: 100, braking: tick < 6,
        currentSurface: tick === 0 ? 'grass' : tick === 3 ? 'ice' : 'street', finishedAt: tick >= finishTick ? playerTime : null },
      { id: 'ai-1', car: 'red', player: false, speed: 90, finishedAt: tick > finishTick ? RIVAL_TIME : null },
      { id: 'ai-2', car: 'green', player: false, speed: 80, finishedAt: null },
    ],
  }))
  return {
    format: 'trackforge-race-replay', formatVersion: 1, sampleTicks: 3, tickSeconds: TICK_SECONDS,
    track, setup: { car, laps, mode: 'normal', difficulty: 'hard', handling: 'arcade', gridPositions: [...GRID], playerTuning },
    result: {
      outcome: 'finished', playerTime, finishGate, splits,
      standings: [{ id: 'ai-1', car: 'red', lap: laps, finishTime: RIVAL_TIME },
        { id: 'player', car, lap: laps, finishTime: playerTime }, { id: 'ai-2', car: 'green', lap: 0, finishTime: null }],
    },
    frames, droppedEvents: 0,
    events: [...splits.map(gateEvent), raceEvent(finishTick, { type: 'race-finished', reason: 'finished' })],
  }
}

test('returns exact sector times, time-weighted telemetry, and raw context', () => {
  const rawTuning = { revision: 'garage-v5', allocation: { speed: 9 } }
  const race = fixture({ playerTuning: rawTuning })
  const { track, difficulty, laps, fingerprint, warnings, recordings: [recording] } = readBalanceRecordings([race])
  assert.equal(track, race.track)
  assert.equal(difficulty, 'hard')
  assert.equal(laps, 1)
  assert.equal(fingerprint, trackFingerprint(race))
  assert.deepEqual(warnings, [])
  assert.deepEqual(recording.gridPositions, GRID)
  assert.equal(recording.playerTuning, rawTuning)
  assert.equal(recording.seconds, PLAYER_TIME)
  assert.equal(recording.clean, true)
  assert.deepEqual(recording.sectors, [
    { lap: 0, gate: 1, seconds: FIRST_SPLIT, brakingSeconds: FIRST_SPLIT, grassSeconds: 0.05, iceSeconds: FIRST_SPLIT - 0.05,
      manualResets: 0, recoveries: 0 },
    { lap: 0, gate: 2, seconds: PLAYER_TIME - FIRST_SPLIT, brakingSeconds: 0.1 - FIRST_SPLIT, grassSeconds: 0, iceSeconds: 0.1 - FIRST_SPLIT,
      manualResets: 0, recoveries: 0 },
  ])
  assert.deepEqual(recording.rivals, [
    { id: 'ai-1', car: 'red', seconds: RIVAL_TIME, recoveries: 0 },
    { id: 'ai-2', car: 'green', seconds: null, recoveries: 0 },
  ])
})

test('counts tick-0 and boundary resets, terminal recovery, and rival incidents separately', () => {
  const race = fixture()
  race.result.splits[0].time = 3 * TICK_SECONDS
  race.events = [
    incident(0, 'manual-reset'), gateEvent(race.result.splits[0]), incident(3, 'manual-reset'),
    incident(6, 'vehicle-recovered', 'ai-1'), incident(8, 'vehicle-recovered'),
    gateEvent(race.result.splits[1]), race.events.at(-1), incident(9, 'vehicle-recovered', 'ai-1'),
  ]
  const { recordings: [recording] } = readBalanceRecordings([race])
  assert.equal(recording.clean, false)
  assert.equal(recording.manualResets, 2)
  assert.equal(recording.recoveries, 1)
  assert.deepEqual(recording.sectors.map(({ manualResets, recoveries }) => [manualResets, recoveries]), [[2, 0], [0, 1]])
  assert.equal(recording.rivals[0].recoveries, 1)
})

test('preserves the recorded order and lap/gate numbering', () => {
  const a = fixture({ laps: 2, car: 'blue' })
  const b = fixture({ laps: 2, car: 'red' })
  const { recordings } = readBalanceRecordings([a, b])
  assert.deepEqual(recordings.map(recording => recording.car), ['blue', 'red'])
  assert.deepEqual(recordings[0].sectors.map(({ lap, gate }) => [lap, gate]), [[0, 1], [0, 2], [1, 1], [1, 2]])
})

test('compares grids and builds without conflating missing grids or object key order', () => {
  const a = fixture({ playerTuning: { allocation: { speed: 7, braking: 2 }, revision: 'garage-v5' } })
  const b = fixture({ playerTuning: { revision: 'garage-v5', allocation: { braking: 2, speed: 7 } } })
  assert.deepEqual(readBalanceRecordings([a, b]).warnings, [])
  delete b.setup.gridPositions
  b.setup.playerTuning.allocation.braking = 3
  const c = fixture()
  c.setup.gridPositions.reverse()
  const { warnings, recordings } = readBalanceRecordings([a, b, c])
  assert.equal(recordings[1].gridPositions, null)
  assert.equal(recordings[2].playerTuning, null)
  assert.deepEqual(warnings, ['One or more starting grids were not recorded.', 'Recorded starting grids differ.', 'Recorded player builds differ.'])
})

test('legacy omitted default starts and handling are comparable', () => {
  const race = fixture()
  delete race.setup.handling
  delete race.track.start
  assert.deepEqual(readBalanceRecordings([fixture(), race]).warnings, [])
})

test('allows reordered markers and cosmetic track changes', () => {
  const a = fixture()
  a.track.recoveryCheckpoints = [0.5, 0.8]
  const b = structuredClone(a)
  b.track.recoveryCheckpoints.reverse()
  b.track.name = 'Renamed'
  assert.deepEqual(readBalanceRecordings([a, b]).warnings, [])
})

const incompatibleCourses = [
  ['geometry', race => { race.track.points[0].x++ }],
  ['start position or direction', race => { race.track.start.ratio = 0.1 }],
  ['start position or direction', race => { race.track.start.reversed = true }],
  ['recovery markers', race => { race.track.recoveryCheckpoints = [0.8] }],
  ['terrain elevation', race => { race.track.terrain.cells[0].level = 2 }],
  ['difficulty', race => { race.setup.difficulty = 'easy' }],
]
for (const [reason, change] of incompatibleCourses) {
  test(`rejects incompatible recordings with different ${reason}`, () => {
    const first = fixture(), second = fixture()
    change(second)
    assert.throws(() => readBalanceRecordings([first, second]), new RegExp(`Recording 2.*different ${reason}`))
  })
}

test('rejects different lap counts and timing layouts', () => {
  assert.throws(() => readBalanceRecordings([fixture(), fixture({ laps: 2 })]), /different lap count/)
  assert.throws(() => readBalanceRecordings([fixture(), fixture({ finishGate: 1 })]), /different timing layout/)
})

const malformedCaptures = [
  [/Expected Arcade/, race => { race.setup.handling = 'simulation' }],
  [/ordinary single-player/, race => { race.setup.mode = 'ghost' }],
  [/ordinary single-player/, race => { race.setup.cupPractice = true }],
  [/ordinary race result/, race => { race.result.practiceOnly = true }],
  [/circuit course/, race => { race.track.routeKind = 'point-to-point' }],
  [/Invalid start/, race => { race.track.start.ratio = 1 }],
  [/Invalid start/, race => { delete race.track.start.reversed }],
  [/finished race result/, race => { race.result = null }],
  [/dropped events/, race => { race.droppedEvents = 1 }],
  [/race events/, race => { delete race.events }],
  [/Missing race finish event/, race => { race.events.pop() }],
  [/invalid timestamp|capture timestamp/i, race => { race.events[0].t = 9 }],
  [/garage builds disagree/, race => { race.result.playerTuning = { revision: 'garage-v5' } }],
  [/Invalid starting grid/, race => { race.setup.gridPositions = [2, 3, 0, 0] }],
  [/timing splits/, race => { race.result.splits.pop() }],
  [/gate sequence/, race => { race.result.splits[0].gate = 2 }],
  [/recorded player gates/, race => { race.events[0].event.time -= 0.001 }],
  [/finish frame/, race => { race.frames.at(-2).vehicles[0].finishedAt = null }],
  [/tick 0/, race => { race.frames.shift() }],
  [/capture frame ticks/, race => { race.frames.splice(1, 1) }],
  [/surface sample/, race => { delete race.frames[0].vehicles[0].currentSurface }],
  [/incomplete race standings/, race => { race.result.standings.pop() }],
]
for (const [expected, change] of malformedCaptures) {
  test(`rejects malformed capture for ${expected.source}`, () => {
    const race = fixture()
    change(race)
    assert.throws(() => readBalanceRecordings([race]), expected)
  })
}
