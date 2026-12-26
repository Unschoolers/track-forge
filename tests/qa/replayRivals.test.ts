// @vitest-environment node
import { RaceSession } from '@/application/race/raceSession'
import { labHardProfiles } from '../../qa/lanes/simulation'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { asTrackId } from '@/domain/model'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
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
  [{ events: [{ tick: 1, event: { type: 'manual-reset' } }, ...replay.events] }, /Manual resets/],
  [{ playerControls: [[1, 0, 1, 0]] }, /through the recorded finish/],
  [{ playerControls: [[1, 0, 1, 0], [3, 0, 1, 0]] }, /player control at tick 2/],
  [{ playerControls: [[1, 0, 1, 0], [2, NaN, 1, 0]] }, /player control at tick 2/],
] as const)('rejects an unsupported or incomplete replay (%j)', (change, message) => {
  expect(() => runReplayRivals({ ...replay, ...change }, 1)).toThrow(message)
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
  const session = new RaceSession({
    random: { next: () => 0.5 },
    scoreStore: { forTrack: () => [], record: () => true, removeTrack: () => true },
    feedback: { unlock() {}, setEnabled() {}, handle() {}, silenceContinuous() {}, destroy() {} },
  })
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
