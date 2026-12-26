// @vitest-environment node
import { RaceSession } from '@/application/race/raceSession'
import { labHardProfiles } from '../../qa/lanes/simulation'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { asTrackId, type Track } from '@/domain/model'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import { replayRandom } from '@/domain/race/replayContract'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { runReplayRivals } from '../../qa/race-analysis/replayRivals'

const setup = { handling: 'arcade', mode: 'normal', car: 'blue', difficulty: 'hard', laps: 1 }
const replay = {
  format: 'trackforge-race-replay', formatVersion: 1, tickSeconds: RACE_TICK_SECONDS,
  setup, playerInputSampleTicks: 1, playerControls: [[1, 0, 1, 0], [2, 0, 1, 0]],
  events: [{ tick: 2, event: { type: 'race-finished', reason: 'finished' } }], droppedEvents: 0,
  result: { outcome: 'finished', playerTime: 0.03, standings: [{ id: 'player', finishTime: 0.03 }] },
}

it.each([
  [{ formatVersion: 2 }, /version 1/],
  [{ playerInputSampleTicks: 2 }, /noncompacted/],
  [{ setup: { ...setup, mode: 'ghost' } }, /ordinary single-player Arcade/],
  [{ setup: { ...setup, handling: 'simulation' } }, /ordinary single-player Arcade/],
  [{ result: null }, /completed ordinary race/],
  [{ droppedEvents: 1 }, /complete race event history/],
  [{ events: [{ tick: 1, event: { type: 'manual-reset' } }, ...replay.events] }, /Invalid manual reset/],
  [{ playerControls: [[1, 0, 1, 0]] }, /through the recorded finish/],
  [{ playerControls: [[1, 0, 1, 0], [3, 0, 1, 0]] }, /player control at tick 2/],
  [{ playerControls: [[1, 0, 1, 0], [2, NaN, 1, 0]] }, /player control at tick 2/],
] as const)('rejects an unsupported or incomplete replay (%j)', (change, message) => {
  expect(() => runReplayRivals({ ...replay, ...change }, 1)).toThrow(message)
})

const manualReset = (tick: unknown, vehicleId = 'player') => ({
  tick, event: { type: 'manual-reset', vehicleId },
})

const resetValidationFinishTick = 62

it.each([
  { resets: [manualReset(1, 'ai-1')], message: /expected the player/ },
  { resets: [manualReset('1')], message: /integer tick/ },
  { resets: [manualReset(0.5)], message: /integer tick/ },
  { resets: [manualReset(-1)], message: /before the finish/ },
  { resets: [manualReset(resetValidationFinishTick)], message: /before the finish/ },
  { resets: [manualReset(resetValidationFinishTick + 1)], message: /before the finish/ },
  { resets: [manualReset(1), manualReset(1)], message: /duplicated/ },
  { resets: [manualReset(61), manualReset(0)], message: /out of order/ },
  { resets: [manualReset(0), manualReset(59)], message: /recovery cooldown/ },
])('rejects invalid reset events ($resets)', ({ resets, message }) => {
  const playerControls = Array.from({ length: resetValidationFinishTick }, (_, index) => [index + 1, 0, 1, 0])
  const finish = { tick: resetValidationFinishTick, event: { type: 'race-finished', reason: 'finished' } }
  expect(() => runReplayRivals({ ...replay, playerControls, events: [...resets, finish] }, 1)).toThrow(message)
})

it('rejects a reset listed after the finish even if its tick predates the finish', () => {
  expect(() => runReplayRivals({ ...replay, events: [...replay.events, manualReset(1)] }, 1)).toThrow(/after the finish/)
})

function diagnosticSession(): RaceSession {
  return new RaceSession({
    random: replayRandom(1),
    scoreStore: { forTrack: () => [], record: () => true, removeTrack: () => true },
    feedback: { unlock() {}, setEnabled() {}, handle() {}, silenceContinuous() {}, destroy() {} },
  })
}

it('reproduces live player resets between logged ticks, including tick zero and the cooldown boundary', () => {
  const track: Track = {
    id: asTrackId('rival-reset-stage'),
    name: 'Rival Reset Stage', version: 8, routeKind: 'point-to-point',
    points: [{ x: 0, y: 0, surface: 'street' }, { x: 1800, y: 0, surface: 'street' }],
    terrain: EMPTY_TERRAIN, trees: [], recoveryCheckpoints: [0.25],
    lighting: 'day', createdAt: 1, updatedAt: 1,
  }
  const session = diagnosticSession()
  try {
    session.start(track, { mode: 'normal', car: 'blue', difficulty: 'normal', laps: 1 })
    const countdown = session.snapshot().state?.countdown
    if (countdown === undefined) throw new Error('Missing race state')
    const control = { steering: 0, throttle: 1, braking: false }
    session.advance(countdown, control)
    const resetTicks = [0, 60, 137]
    for (let tick = 0; tick < 1800 && !session.snapshot().result; tick++) {
      if (resetTicks.includes(tick)) session.resetPlayer()
      session.advance(RACE_TICK_SECONDS, control)
    }
    const recorded = session.diagnosticsReport()
    if (!recorded?.result) throw new Error('Missing completed diagnostic replay')
    expect(recorded.events.filter(({ event }) => event.type === 'manual-reset').map(({ tick }) => tick)).toEqual(resetTicks)

    const result = runReplayRivals(recorded, 1)
    expect(result.vehicles.find(vehicle => vehicle.player)?.finishSeconds).toBe(recorded.result.playerTime)
  } finally {
    session.destroy()
  }
})

const exportedPath = process.env.TRACKFORGE_RIVAL_REPLAY
it.skipIf(!exportedPath)('simulates live rivals against the exported player control trace', () => {
  if (!exportedPath) throw new Error('TRACKFORGE_RIVAL_REPLAY is required')
  const exported: unknown = JSON.parse(readFileSync(exportedPath, 'utf8'))
  const result = runReplayRivals(exported, Number(process.env.TRACKFORGE_RIVAL_SEED ?? '1'))
  expect(result.vehicles).toHaveLength(4)
  console.log(`TRACKFORGE_RIVAL_DIAGNOSTIC ${JSON.stringify(result)}`)
}, 180_000)

it('uses the simulator calibration only for live Hard opponents', () => {
  const track = createStarterTrack(asTrackId('calibration'), 1)
  const session = diagnosticSession()
  const start = (difficulty: 'normal' | 'easy' | 'hard', mode: 'normal' | 'time-trial' = 'normal') => {
    session.start(track, { car: 'green', difficulty, mode, laps: 1 })
    return session.snapshot().state?.aiProfileOverrides
  }
  try {
    expect(start('hard')).toEqual(labHardProfiles)
    expect(start('easy')).toBeUndefined()
    expect(start('normal')).toBeUndefined()
    expect(start('hard', 'time-trial')).toBeUndefined()
  } finally {
    session.destroy()
  }
})
