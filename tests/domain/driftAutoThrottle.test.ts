import { expect, it } from 'vitest'
import { CAR_IDS, type CarId } from '@/domain/carId'
import { applyDriftAutoThrottle } from '@/domain/race/driftAutoThrottle'
import { DEFAULT_DRIFT_BUILD, type DriftBuild } from '@/domain/race/driftBuild'
import { circuit, road } from '@/domain/race/driftLayouts'
import { type DriftRun, startDriftRun, stepDriftRun } from '@/domain/race/driftRun'
import { DRIFT_TRACTION } from '@/domain/race/driftTuning'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import type { DriverInput } from '@/domain/race/raceState'

const path = road(circuit)
const full = { steering: 0, throttle: 1, braking: false }
const tap = { ...full, steering: -1, braking: true }
const turn = { ...full, steering: -1 }
const redBuild = { steering: 6, rearGrip: 4, power: 7, braking: 3 }

function atSpeed(run: DriftRun, speed: number, rearSlip = 0) {
  const driftContact = { rearSlip, heldSeconds: 0, sliding: rearSlip > 0, direction: 0 }
  return { ...run, driver: { ...run.driver, speed, driftContact } }
}

it.each(CAR_IDS)('keeps %s launch, braking, coast and steering intact and retains drive as slip builds', car => {
  const run = startDriftRun(path, car, circuit.laps, circuit.seconds)
  expect(applyDriftAutoThrottle(atSpeed(run, 150), full)).toBe(full)
  const fast = atSpeed(run, 280)
  expect(applyDriftAutoThrottle(fast, tap)).toBe(tap)
  const coast = { ...full, throttle: 0 }
  expect(applyDriftAutoThrottle(fast, coast)).toBe(coast)
  const approach = applyDriftAutoThrottle(fast, turn)
  expect(approach.steering).toBe(turn.steering)
  expect(approach.throttle).toBeGreaterThan(0)
  expect(approach.throttle).toBeLessThan(1)
  const slide = atSpeed(run, 280, DRIFT_TRACTION.counterSlipRadians)
  const powered = applyDriftAutoThrottle(slide, turn)
  expect(powered.throttle).toBeGreaterThan(approach.throttle)
  expect(powered.throttle).toBeLessThanOrEqual(1)
  expect(applyDriftAutoThrottle(slide, { ...turn, steering: 1 }).throttle).toBe(powered.throttle)
})

function firstTurn(car: CarId, build: DriftBuild, distance: number, tuned: boolean) {
  let run = startDriftRun(path, car, circuit.laps, circuit.seconds, { build })
  function advance(input: DriverInput) {
    run = stepDriftRun(run, tuned ? applyDriftAutoThrottle(run, input) : input)
  }
  while (run.driver.x - run.start.x < distance && run.status === 'driving') advance(full)
  for (let tick = 0; tick < 6; tick++) advance(tap)
  for (let tick = 0; tick < 1 / RACE_TICK_SECONDS; tick++) {
    advance(turn)
    if (!run.driver.driftContact?.sliding || !run.progress.inBounds || !run.progress.attached) return false
  }
  return run.status === 'driving'
}

it.each([
  { car: 'red', build: redBuild, before: 3, after: 11 },
  { car: 'blue', build: DEFAULT_DRIFT_BUILD, before: 6, after: 10 },
  { car: 'green', build: DEFAULT_DRIFT_BUILD, before: 9, after: 10 },
  { car: 'yellow', build: DEFAULT_DRIFT_BUILD, before: 11, after: 11 },
] as const)('keeps $car sliding inside the first circuit turn across early and late taps', ({ car, build, before, after }) => {
  const entries = Array.from({ length: 11 }, (_, index) => 230 + index * 10)
  expect(entries.filter(distance => firstTurn(car, build, distance, false))).toHaveLength(before)
  expect(entries.filter(distance => firstTurn(car, build, distance, true)).length).toBeGreaterThanOrEqual(after)
})
