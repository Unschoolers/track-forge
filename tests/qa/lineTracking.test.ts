// @vitest-environment node
import { expect, it } from 'vitest'
import { createRaceLinePilot } from '@/application/calibration/raceLinePilot'
import { asTrackId, type Track } from '@/domain/model'
import { DEFAULT_DRIFT_BUILD } from '@/domain/race/driftBuild'
import { sprint } from '@/domain/race/driftLayouts'
import type { DriverInput } from '@/domain/race/raceState'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { MAX_REPLAY_TICKS } from '@/domain/race/replayContract'
import { adaptiveDriftControls, sprintTraces } from '../../qa/lanes/driftGarageInputs'
import { discoverDriftLine } from '../../qa/lanes/driftLineSearch'
import { compareDriftTracking, compareRaceTracking } from '../../qa/lanes/lineTracking'

const stage: Track = {
  ...createStarterTrack(asTrackId('line-tracking'), 1),
  routeKind: 'point-to-point',
  points: Array.from({ length: 10 }, (_, index) => ({
    x: index * 160, y: 0, surface: 'street', curve: 'smooth', tension: 0.5, id: `stage-${index}`,
  })),
  start: { ratio: 0, reversed: false },
}
const straight: DriverInput = { steering: 0, throttle: 1, braking: false }

function driveStraight() {
  const pilot = createRaceLinePilot(stage, 'blue', 1)
  let state = pilot.initial
  const inputs: DriverInput[] = []
  for (let tick = 0; tick < MAX_REPLAY_TICKS && state.timeMicros === null; tick++) {
    const next = pilot.step(state, straight, state.pilot)
    if (!next) throw new Error('Straight fixture did not stay clean')
    inputs.push(straight)
    state = next
  }
  if (state.timeMicros === null) throw new Error('Straight fixture did not finish')
  return { inputs, time: state.timeMicros }
}

function checkTrials(result: ReturnType<typeof compareRaceTracking>) {
  for (const mode of [result.raw, result.feedback]) {
    expect(mode.trials).toBe(8)
    expect(mode.results).toHaveLength(8)
    expect(mode.finishes).toBe(mode.results.filter(value => value !== null).length)
    expect(mode.results.every(value => value === null || Number.isSafeInteger(value) && value > 0)).toBe(true)
  }
}

it('replays an exact stock Race line and measures deterministic raw/feedback perturbations in microseconds', () => {
  const { inputs, time } = driveStraight()
  const result = compareRaceTracking(stage, 'blue', 1, inputs)
  checkTrials(result)
  // The uncompensated steering disturbances may miss a gate even on a straight.
  expect(result.raw.finishes).toBeGreaterThan(0)
  expect(result.raw.finishes).toBeLessThan(result.feedback.finishes)
  expect(result.feedback.finishes).toBe(8)
  expect(result.raw.results.some(value => value !== null && value > time)).toBe(true)
  expect(result.raw.results).not.toEqual(result.feedback.results)
  expect(compareRaceTracking(stage, 'blue', 1, inputs)).toEqual(result)
})

it('rejects missing, trailing and non-finishing Race witnesses before the sensitivity trials', () => {
  const { inputs } = driveStraight()
  expect(() => compareRaceTracking(stage, 'blue', 1, [])).toThrow('exact clean scoring witness')
  expect(() => compareRaceTracking(stage, 'blue', 1, inputs.slice(0, -1))).toThrow('exact clean scoring witness')
  expect(() => compareRaceTracking(stage, 'blue', 1, [...inputs, straight])).toThrow('exact clean scoring witness')
})

it.each(['manual', 'auto'] as const)('uses actual Drift %s pedal and reports deterministic clean points', pedals => {
  const search = discoverDriftLine(sprint, 'blue', DEFAULT_DRIFT_BUILD, pedals, {
    budget: 24, seeds: [...sprintTraces, ...adaptiveDriftControls],
  })
  const best = search.best
  if (!best) throw new Error('Missing S-bend scoring witness')
  const result = compareDriftTracking(sprint, 'blue', DEFAULT_DRIFT_BUILD, pedals, best.inputs)
  checkTrials(result)
  expect(result.feedback.finishes).toBeGreaterThan(0)
  expect(result.raw.results).not.toEqual(result.feedback.results)
  expect(compareDriftTracking(sprint, 'blue', DEFAULT_DRIFT_BUILD, pedals, best.inputs)).toEqual(result)
  expect(() => compareDriftTracking(sprint, 'blue', DEFAULT_DRIFT_BUILD, pedals, best.inputs.slice(0, -1))).toThrow('exact clean scoring witness')
  expect(() => compareDriftTracking(sprint, 'blue', DEFAULT_DRIFT_BUILD, pedals, [...best.inputs, [0, 1, false]])).toThrow('exact clean scoring witness')
})
