// @vitest-environment node
import { expect, it } from 'vitest'
import { CAR_IDS } from '@/domain/carId'
import { DRIFT_CHECKPOINT_COUNT } from '@/domain/race/driftCourse'
import { circuit, sprint, street } from '@/domain/race/driftLayouts'
import { MIN_DRIFT_REFERENCE_PROFILES, simulateDriftReference } from '../../qa/lanes/driftReference'

it.each(CAR_IDS)('calibrates both preset Drift courses with %s', car => {
  const sprintResult = simulateDriftReference(sprint, car)
  const circuitResult = simulateDriftReference(circuit, car)
  const roster = (result: typeof sprintResult) => result.profiles.map(({ profile, pedals }) => ({ profile, pedals }))
  expect(roster(circuitResult)).toEqual(roster(sprintResult))

  for (const [layout, result] of [[sprint, sprintResult], [circuit, circuitResult]] as const) {
    const eligible = result.profiles.filter(trial =>
      trial.status === 'finished' && trial.points > 0 && !trial.outOfBoundsTicks && !trial.detachedTicks)
    const completedGates = layout.laps * (DRIFT_CHECKPOINT_COUNT + 1)
    expect(eligible.every(trial => trial.gates === completedGates && trial.finishTicks !== null)).toBe(true)
    expect(result.counts.eligible).toBe(eligible.length)
    expect(result.counts.eligibleProfiles).toBeGreaterThanOrEqual(MIN_DRIFT_REFERENCE_PROFILES)
    const scores = eligible.map(trial => trial.points)
    expect(result.reference).toEqual({
      points: expect.any(Number), minPoints: Math.min(...scores), maxPoints: Math.max(...scores),
    })
    const median = result.reference?.points ?? -1
    expect(scores.filter(points => points >= median).length).toBeGreaterThanOrEqual(scores.length / 2)
    expect(scores.filter(points => points <= median).length).toBeGreaterThanOrEqual(scores.length / 2)
    expect(result.profiles.some(trial => trial.brakeTaps > 0 && trial.brakingTicks >= trial.brakeTaps)).toBe(true)
  }
})

it('is repeatable on custom reversed geometry with a specified build', () => {
  const points = street(sprint.points.toReversed().map(({ x, y }) => ({ x: 1.05 * x, y: 1.05 * y })))
  const layout = { ...sprint, points }
  const build = { steering: 6, rearGrip: 4, power: 7, braking: 3 }
  const result = simulateDriftReference(layout, 'red', build)
  expect(result.build).toEqual(build)
  expect(result.counts.eligible).toBeGreaterThan(0)
  expect(simulateDriftReference(layout, 'red', build)).toEqual(result)
  expect(simulateDriftReference({ ...layout, points: points.toReversed() }, 'red', build).profiles)
    .not.toEqual(result.profiles)
})

it('reports zero-score finishes without using them for calibration', () => {
  const straight = { ...sprint, points: street([{ x: 0, y: 0 }, { x: 600, y: 0 }]) }
  const result = simulateDriftReference(straight, 'blue')
  expect(result.counts.dnf).toBe(0)
  expect(result.counts.zeroScore).toBe(result.counts.trials)
  expect(result.counts.eligible).toBe(0)
  expect(result.reference).toBeNull()
})

it('reports attempts that run out of time with no finish time or reference', () => {
  const longStraight = { ...sprint, seconds: 10, points: street([{ x: 0, y: 0 }, { x: 6_000, y: 0 }]) }
  const result = simulateDriftReference(longStraight, 'red')
  expect(result.counts.dnf).toBe(result.counts.trials)
  expect(result.profiles.every(trial => trial.finishTicks === null)).toBe(true)
  expect(result.reference).toBeNull()
})

it('withholds a reference when clean finishes repeat too few distinct drivers', () => {
  const hairpin = street([
    { x: 50, y: 750 }, { x: 450, y: 730 }, { x: 860, y: 500 },
    { x: 850, y: 200 }, { x: 500, y: 100 }, { x: 130, y: 145 },
  ])
  const result = simulateDriftReference({ ...sprint, seconds: 26, points: hairpin }, 'blue')
  expect(result.counts.eligible).toBeGreaterThanOrEqual(MIN_DRIFT_REFERENCE_PROFILES)
  expect(result.counts.eligibleProfiles).toBeLessThan(MIN_DRIFT_REFERENCE_PROFILES)
  expect(result.reference).toBeNull()
})
