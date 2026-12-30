import { describe, expect, it } from 'vitest'
import {
  cars, createSetup, drive, simulate, summarize,
  DRIFT_HELD_BRAKE_TICKS, DRIFT_PROBE_SPEEDS, DRIFT_REFERENCE_SPEED,
  DRIFT_RECOVERY_TICKS, DRIFT_SLIP_THRESHOLD_DEGREES, DRIFT_SUSTAINED_TICKS,
  DRIFT_TAP_TICKS, DRIFT_HALF_TAP_TICKS, DRIFT_STRAIGHT_BRAKE_TICKS,
} from '../../qa/lanes/driftTrace'

describe('real tire force drift handling traces', () => {
  it.each(cars)('%s reports initiated slip, ordinary comparison, and release recovery', car => {
    const comparisons = []
    for (const direction of [-1, 1] as const) {
      const { vehicle, context } = createSetup(car, DRIFT_REFERENCE_SPEED)
      const inputs = [
        ...Array.from({ length: DRIFT_TAP_TICKS }, () => drive(direction, true)),
        ...Array.from({ length: DRIFT_SUSTAINED_TICKS }, () => drive(direction)),
      ]
      const drift = simulate(vehicle, context, inputs, true)
      const ordinary = simulate(vehicle, context, inputs, false)
      const released = simulate(drift.at(-1) ?? vehicle, context,
        Array.from({ length: DRIFT_RECOVERY_TICKS }, () => drive(0)), true)
      comparisons.push({
        direction,
        drift: summarize(drift.slice(DRIFT_TAP_TICKS)),
        ordinary: summarize(ordinary.slice(DRIFT_TAP_TICKS)),
        release: summarize(released),
      })
    }
    expect(comparisons.every(result => result.drift.finite && result.ordinary.finite && result.release.finite)).toBe(true)
    expect(comparisons.every(result => result.drift.longestSlipSeconds > 1.5)).toBe(true)
    expect(comparisons.every(result => Math.abs(result.drift.finalSlipDegrees) > DRIFT_SLIP_THRESHOLD_DEGREES)).toBe(true)
    expect(comparisons.every(result => result.ordinary.longestSlipSeconds === 0)).toBe(true)
    expect(comparisons.every(result => Math.abs(result.release.finalSlipDegrees) < DRIFT_SLIP_THRESHOLD_DEGREES)).toBe(true)
  }, 30000)

  it.each(cars)('%s reports speed, straight-braking, and held-brake traces', car => {
    const speedComparisons = []
    for (const speed of DRIFT_PROBE_SPEEDS) {
      const { vehicle, context } = createSetup(car, speed)
      const samples = simulate(vehicle, context, [
        ...Array.from({ length: DRIFT_TAP_TICKS }, () => drive(1, true)),
        ...Array.from({ length: DRIFT_SUSTAINED_TICKS }, () => drive(1)),
      ], true)
      speedComparisons.push({ speed, trace: summarize(samples.slice(DRIFT_TAP_TICKS)) })
    }
    const straight = createSetup(car, DRIFT_REFERENCE_SPEED)
    const straightBrake = simulate(straight.vehicle, straight.context,
      Array.from({ length: DRIFT_STRAIGHT_BRAKE_TICKS }, () => drive(0, true)), true)
    const held = createSetup(car, DRIFT_REFERENCE_SPEED)
    const heldBrake = simulate(held.vehicle, held.context,
      Array.from({ length: DRIFT_HELD_BRAKE_TICKS }, () => drive(1, true)), true)
    expect([...speedComparisons.map(result => result.trace.finite),
      summarize(straightBrake).finite, summarize(heldBrake).finite].every(Boolean)).toBe(true)
    expect(summarize(straightBrake).maxSlipDegrees).toBeLessThan(DRIFT_SLIP_THRESHOLD_DEGREES)
  }, 30000)

  it.each(cars)('%s reverses actual slip after a sustained opposite-steering transition', car => {
    const { vehicle, context } = createSetup(car, DRIFT_REFERENCE_SPEED)
    const initiating = simulate(vehicle, context, [
      ...Array.from({ length: DRIFT_TAP_TICKS }, () => drive(1, true)),
      ...Array.from({ length: DRIFT_SUSTAINED_TICKS }, () => drive(1)),
    ], true)
    const before = summarize(initiating.slice(DRIFT_TAP_TICKS))
    const after = summarize(simulate(initiating.at(-1) ?? vehicle, context,
      Array.from({ length: DRIFT_SUSTAINED_TICKS }, () => drive(-1)), true))
    expect(Math.abs(before.finalSlipDegrees)).toBeGreaterThan(DRIFT_SLIP_THRESHOLD_DEGREES)
    expect(Math.abs(after.finalSlipDegrees)).toBeGreaterThan(DRIFT_SLIP_THRESHOLD_DEGREES)
    expect(Math.sign(after.finalSlipDegrees)).toBe(-Math.sign(before.finalSlipDegrees))
  })

  it.each(cars)('%s changes real slip duration when the driver lifts or straightens after the same tap', car => {
    const { vehicle, context } = createSetup(car, DRIFT_REFERENCE_SPEED)
    const tap = Array.from({ length: DRIFT_TAP_TICKS }, () => drive(1, true))
    const hold = summarize(simulate(vehicle, context, [...tap,
      ...Array.from({ length: DRIFT_SUSTAINED_TICKS }, () => drive(1))], true).slice(DRIFT_TAP_TICKS))
    const lift = summarize(simulate(vehicle, context, [...tap,
      ...Array.from({ length: DRIFT_SUSTAINED_TICKS }, () => drive(1, false, 0))], true).slice(DRIFT_TAP_TICKS))
    const straighten = summarize(simulate(vehicle, context, [...tap,
      ...Array.from({ length: DRIFT_SUSTAINED_TICKS }, () => drive(0))], true).slice(DRIFT_TAP_TICKS))
    expect(hold.longestSlipSeconds).toBeGreaterThan(1.5)
    expect(lift.longestSlipSeconds).toBeLessThan(hold.longestSlipSeconds)
    expect(straighten.longestSlipSeconds).toBeLessThan(hold.longestSlipSeconds)
  })

  it.each(cars)('%s does not arm sliding contact after invalid gestures release', car => {
    const gestures = [
      { name: 'straight brake', inputs: Array.from({ length: DRIFT_TAP_TICKS }, () => drive(0, true)), direction: 1 },
      { name: 'direction change during press', inputs: [
        ...Array.from({ length: DRIFT_HALF_TAP_TICKS }, () => drive(1, true)),
        ...Array.from({ length: DRIFT_TAP_TICKS - DRIFT_HALF_TAP_TICKS }, () => drive(-1, true)),
      ], direction: -1 },
      { name: 'held brake', inputs: Array.from({ length: DRIFT_HELD_BRAKE_TICKS }, () => drive(1, true)), direction: 1 },
    ] as const
    for (const gesture of gestures) {
      const { vehicle, context } = createSetup(car, DRIFT_REFERENCE_SPEED)
      const released = simulate(vehicle, context, [...gesture.inputs, drive(gesture.direction)], true).at(-1)
      expect(released?.driftContact?.sliding, gesture.name).toBe(false)
    }
  })
})
