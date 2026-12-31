// @vitest-environment node
import { expect, it } from 'vitest'
import { asTrackId, type Track } from '@/domain/model'
import type { DriverInput } from '@/domain/race/raceState'
import { freezeCupCourse } from '@/domain/race/remoteCupCourse'
import { MAX_REPLAY_TICKS, ReplayControls } from '@/domain/race/replayContract'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { simulateReplay } from '../../apps/api/validation/race-verifier'
import { createRaceLinePilot } from '@/application/calibration/raceLinePilot'

const starter = createStarterTrack(asTrackId('race-line-pilot'), 1)
const stage: Track = {
  ...starter, name: 'Straight stage', routeKind: 'point-to-point',
  points: Array.from({ length: 10 }, (_, index) => ({
    x: index * 160, y: 0, surface: 'street', curve: 'smooth', tension: 0.5, id: `stage-${index}`,
  })),
  start: { ratio: 0.3, reversed: true },
}
const reverse: Track = { ...starter, start: { ratio: 0.25, reversed: true } }
const forwardInput: DriverInput = { steering: 0, throttle: 1, braking: false }

function drive(track: Track, laps: number) {
  const pilot = createRaceLinePilot(track, 'blue', laps)
  let state = pilot.initial
  const inputs: DriverInput[] = []
  for (let tick = 0; tick < MAX_REPLAY_TICKS && state.timeMicros === null; tick++) {
    const plan = pilot.plan(state)
    expect(Object.keys(plan.input).sort()).toEqual(['braking', 'steering', 'throttle'])
    const next = pilot.step(state, plan.input, plan.pilot)
    if (!next) throw new Error('Race pilot failed to drive a clean test line')
    expect(next.progress).toBeGreaterThanOrEqual(state.progress)
    state = next
    inputs.push(plan.input)
  }
  if (state.timeMicros === null) throw new Error('Race pilot timed out')
  return { pilot, inputs, state }
}

it('uses stock solo physics with the authored grid, course direction and physical gates', () => {
  const { initial } = createRaceLinePilot(reverse, 'blue', 2)
  expect(initial.race).toMatchObject({ difficulty: 'normal', reversed: true, phase: 'running', tick: 0, countdown: 0, totalLaps: 2 })
  expect(initial.race.startPathIndex).toBeGreaterThan(0)
  expect(initial.race.timingGates?.length).toBeGreaterThan(0)
  expect(initial.race.playerPhysics).toBeUndefined()
  expect(initial.race.driftBoostRules).toBeUndefined()
  expect(initial.race.vehicles).toEqual([initial.vehicle])
  expect(initial.vehicle.player).toBe(true)
  expect(initial.vehicle.ai).toBeNull()
  expect(initial.progress).toBe(0)
})

it.each([
  { name: 'a point-to-point stage', track: stage, laps: 1, direction: 'forward' },
  { name: 'a reversed circuit with an authored start and two laps', track: reverse, laps: 2, direction: 'reverse' },
])('matches the actual Cup replay verifier on $name', async ({ track, laps, direction }) => {
  const frozen = freezeCupCourse(track, `official-event-${'a'.repeat(64)}`)
  const { pilot, inputs, state } = drive(frozen, laps)
  expect(state.timeMicros).toBeGreaterThan(0)
  expect(state.vehicle.lap).toBe(laps)
  expect(pilot.verify(inputs)).toBe(state.timeMicros)
  const controls = new ReplayControls()
  for (const input of inputs) controls.append(input.steering, input.throttle, input.braking)
  const actual = await simulateReplay(JSON.stringify(frozen), {
    car: 'blue', laps, seed: 42,
    cup: { attemptId: '00000000-0000-0000-0000-000000000000', revision: 'a'.repeat(64), roundIndex: 0, lighting: 'day', weather: 'clear' },
  }, controls.snapshot())
  expect(actual).toMatchObject({
    finished: true, ticks: inputs.length, timeMicros: state.timeMicros,
    routeKind: track.routeKind ?? 'circuit', direction,
  })
})

it('rejects incomplete or trailing traces and AI-only or out-of-range input', () => {
  const { pilot, inputs, state } = drive(stage, 1)
  expect(pilot.verify(inputs.slice(0, -1))).toBeNull()
  expect(pilot.verify([...inputs, forwardInput])).toBeNull()
  expect(pilot.verify([{ ...forwardInput, brakePressure: 0.2 }, ...inputs])).toBeNull()
  expect(pilot.verify([{ ...forwardInput, boostRequested: true }, ...inputs])).toBeNull()
  expect(pilot.step(pilot.initial, { ...forwardInput, throttle: 1.1 }, pilot.initial.pilot)).toBeNull()
  expect(pilot.step(pilot.initial, { ...forwardInput, steering: NaN }, pilot.initial.pilot)).toBeNull()
  expect(pilot.step(state, forwardInput, state.pilot)).toBeNull()
})

it('stops a candidate before an automatic recovery can produce a valid prefix', () => {
  const pilot = createRaceLinePilot(stage, 'blue', 1)
  const initial = pilot.initial
  // Force only this isolated test tick to exercise the real stuck recovery event.
  // The production optimizer never injects poses or changes player state.
  const vehicle = { ...initial.vehicle, stuckDuration: 2.5 }
  const race = { ...initial.race, elapsed: 2, vehicles: [vehicle] }
  expect(pilot.step({ ...initial, race, vehicle }, forwardInput, initial.pilot)).toBeNull()
})

it('rejects unsupported setup combinations and tracks outside the Cup verifier envelope', () => {
  expect(() => createRaceLinePilot(stage, 'blue', 2)).toThrow('Invalid stock Race line setup')
  expect(() => createRaceLinePilot(reverse, 'blue', 6)).toThrow('Invalid stock Race line setup')
  expect(() => createRaceLinePilot({ ...stage, points: stage.points.slice(0, 2) }, 'blue', 1)).toThrow('Track exceeds Cup replay limits')
})
