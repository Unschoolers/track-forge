import { describe, expect, it } from 'vitest'
import { DRIFT_BOOST_V1_RULES, qualifies } from '@/domain/race/driftBoost'
import { advanceDriftScore, initialDriftScore } from '@/domain/race/driftScoring'
import { driftDriveScale, driftSteeringLimit, type DriftVehicle } from '@/domain/race/driftTraction'
import { driftProfileTrace, driftSwitch } from '../../qa/lanes/driftProfileTrace'
import {
  cars, createSetup, drive, simulate, summarize, DRIFT_REFERENCE_SPEED,
  DRIFT_SLIP_THRESHOLD_DEGREES, DRIFT_TAP_TICKS,
} from '../../qa/lanes/driftTrace'
import { requireFixture } from '../fixtures/requireFixture'

function scoreSwitch({ left, center, right }: ReturnType<typeof driftSwitch>) {
  let score = initialDriftScore()
  const advance = (frame: DriftVehicle, corner: number) => {
    const eligible = qualifies({ ...frame, onRoad: true, collision: false, recovering: false }, DRIFT_BOOST_V1_RULES)
    score = advanceDriftScore(score, { corner, eligible, outOfBounds: false, recovered: false, finished: false })
  }
  for (const frame of left) advance(frame, -1)
  for (const frame of center) advance(frame, 0)
  const straight = score
  for (const frame of right) advance(frame, 2)
  return { straight, score }
}

describe('Drift-only powered handling', () => {
  it('gives only Yellow extra pull and tapers it away at the speed limit', () => {
    expect(driftDriveScale('yellow', 0.5)).toBeCloseTo(1.45)
    expect(driftDriveScale('yellow', 0.8)).toBeCloseTo(1.216)
    expect(driftDriveScale('yellow', 1)).toBe(1)
    expect(driftDriveScale('yellow', 1.1)).toBe(1)
    for (const car of ['blue', 'green', 'red'] as const) expect(driftDriveScale(car, 0.5)).toBe(1)
  })

  it('keeps Yellow on the standard acceleration curve outside a slide', () => {
    const { vehicle, context } = createSetup('yellow', 130)
    const inputs = Array.from({ length: 120 }, () => drive(0))
    const normal = simulate(vehicle, context, inputs, false)
    const drift = simulate(vehicle, context, inputs, true)
    expect(drift.map(frame => frame.speed)).toEqual(normal.map(frame => frame.speed))
  })

  it.each(cars)('%s responds to steering and accelerates under load with real slip', car => {
    const { full, partial, power, retained, reversed } = driftProfileTrace(car)
    expect(full.finalSlipDegrees).toBeGreaterThanOrEqual(35)
    expect(full.maxSlipDegrees).toBeLessThanOrEqual(45)
    expect(partial.finalSlipDegrees).toBeLessThan(full.finalSlipDegrees - 4)
    expect(power.endSpeed).toBeGreaterThan(power.startSpeed)
    expect(power.longestSlipSeconds).toBeGreaterThanOrEqual(0.5)
    expect(retained).toBe(true)
    expect(reversed.finalSlipDegrees).toBeLessThanOrEqual(-35)
    expect(reversed.maxSlipDegrees).toBeLessThanOrEqual(45)
  })

  it.each(cars)('%s links opposite turns across powered steering gaps without scoring grip', car => {
    for (const ticks of [12, 30, 60]) {
      const frames = driftSwitch(car, ticks)
      const { straight, score } = scoreSwitch(frames)
      expect(score.multiplier).toBe(1.5)
      expect(score.linkedCorners).toEqual([-1, 2])
      expect(summarize(frames.right).finalSlipDegrees).toBeLessThan(-35)
      if (ticks === 60) {
        expect(straight.pending).toBe(0)
        expect(straight.ticksSinceScore).toBeGreaterThan(30)
        expect(straight.banked).toBeGreaterThan(0)
      }
    }
  })

  it.each(cars)('%s regains grip after lifting or a longer straight', car => {
    for (const frames of [driftSwitch(car, 60, 0), driftSwitch(car, 90)]) {
      expect(frames.center.at(-1)?.driftContact?.sliding).toBe(false)
      expect(summarize(frames.right).maxSlipDegrees).toBeLessThan(DRIFT_SLIP_THRESHOLD_DEGREES)
      expect(scoreSwitch(frames).score.multiplier).toBe(1)
    }
  })

  it.each(cars)('%s releases the brake on the first powered tick and keeps normal straight braking', car => {
    const { vehicle, context } = createSetup(car, DRIFT_REFERENCE_SPEED)
    const turn = Array.from({ length: DRIFT_TAP_TICKS }, () => drive(1, true))
    const frames = simulate(vehicle, context, [...turn, drive(1)], true)
    const lastBrake = requireFixture(frames.at(-2))
    const release = requireFixture(frames.at(-1))
    expect(release.brakePressure).toBe(0)
    expect(release.speed).toBeGreaterThan(lastBrake.speed)
    const straight = turn.map(() => drive(0, true))
    const normal = simulate(vehicle, context, straight, false)
    const braking = simulate(vehicle, context, straight, true)
    expect(braking.map(frame => frame.speed)).toEqual(normal.map(frame => frame.speed))
  })

  it.each(cars)('%s applies the Drift steering curve before blending to 60 degrees of opposite lock', car => {
    const speedRatio = 2 / 3
    const normal = driftSteeringLimit(car, speedRatio, 0)
    expect(normal).toBeLessThan(driftSteeringLimit(car, 0, 0))
    expect(driftSteeringLimit(car, speedRatio, 1)).toBeCloseTo(Math.PI / 3)
    expect(driftSteeringLimit(car, speedRatio, 0.5)).toBeCloseTo((normal + Math.PI / 3) / 2)
  })
})
