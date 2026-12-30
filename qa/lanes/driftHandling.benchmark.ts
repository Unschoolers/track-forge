// @vitest-environment node
import { expect, it } from 'vitest'
import { driftProfileTrace } from './driftProfileTrace'
import {
  cars, createSetup, drive, simulate, summarize,
  DRIFT_HELD_BRAKE_TICKS, DRIFT_PROBE_SPEEDS,
  DRIFT_REFERENCE_SPEED, DRIFT_RELEASE_TICKS, DRIFT_STRAIGHT_BRAKE_TICKS,
  DRIFT_SUSTAINED_TICKS, DRIFT_TAP_TICKS, DRIFT_HALF_TAP_TICKS,
} from './driftTrace'

it.each(cars)('reports actual tire slip and recovery telemetry for %s', car => {
  const turnResults = []
  for (const direction of [-1, 1] as const) {
    const { vehicle, context } = createSetup(car, DRIFT_REFERENCE_SPEED)
    const inputs = [...Array.from({ length: DRIFT_TAP_TICKS }, () => drive(direction, true)),
      ...Array.from({ length: DRIFT_SUSTAINED_TICKS }, () => drive(direction))]
    const drift = simulate(vehicle, context, inputs, true)
    const ordinary = simulate(vehicle, context, inputs, false)
    const release = simulate(drift.at(-1) ?? vehicle, context,
      Array.from({ length: DRIFT_RELEASE_TICKS }, () => drive(0)), true)
    const opposing = simulate(drift.at(-1) ?? vehicle, context,
      Array.from({ length: DRIFT_SUSTAINED_TICKS }, () => drive(-direction)), true)
    const driftTrace = summarize(drift.slice(DRIFT_TAP_TICKS))
    const opposingTrace = summarize(opposing)
    turnResults.push({ direction, drift: driftTrace, ordinary: summarize(ordinary.slice(DRIFT_TAP_TICKS)),
      opposing: opposingTrace, signReversed: Math.sign(driftTrace.finalSlipDegrees) !==
        Math.sign(opposingTrace.finalSlipDegrees), release: summarize(release) })
  }

  const speedResults = DRIFT_PROBE_SPEEDS.map(speed => {
    const { vehicle, context } = createSetup(car, speed)
    const inputs = [...Array.from({ length: DRIFT_TAP_TICKS }, () => drive(1, true)),
      ...Array.from({ length: DRIFT_SUSTAINED_TICKS }, () => drive(1))]
    return { speed, trace: summarize(simulate(vehicle, context, inputs, true).slice(DRIFT_TAP_TICKS)) }
  })
  const straight = createSetup(car, DRIFT_REFERENCE_SPEED)
  const straightBrake = summarize(simulate(straight.vehicle, straight.context,
    Array.from({ length: DRIFT_STRAIGHT_BRAKE_TICKS }, () => drive(0, true)), true))
  const held = createSetup(car, DRIFT_REFERENCE_SPEED)
  const heldBrake = summarize(simulate(held.vehicle, held.context,
    Array.from({ length: DRIFT_HELD_BRAKE_TICKS }, () => drive(1, true)), true))
  const inputVariants = []
  for (const [label, continuation] of [
    ['throttle-and-turn', () => drive(1)],
    ['lift-while-turning', () => drive(1, false, 0)],
    ['straighten-with-throttle', () => drive(0)],
  ] as const) {
    const setup = createSetup(car, DRIFT_REFERENCE_SPEED)
    const inputs = [...Array.from({ length: DRIFT_TAP_TICKS }, () => drive(1, true)),
      ...Array.from({ length: DRIFT_SUSTAINED_TICKS }, continuation)]
    inputVariants.push({ label, trace: summarize(simulate(setup.vehicle, setup.context, inputs, true).slice(DRIFT_TAP_TICKS)) })
  }
  const invalidGestures = []
  for (const [label, prefix, direction] of [
    ['straight-brake', Array.from({ length: DRIFT_TAP_TICKS }, () => drive(0, true)), 1],
    ['direction-change-during-tap', [
      ...Array.from({ length: DRIFT_HALF_TAP_TICKS }, () => drive(1, true)),
      ...Array.from({ length: DRIFT_TAP_TICKS - DRIFT_HALF_TAP_TICKS }, () => drive(-1, true)),
    ], -1],
    ['held-brake', Array.from({ length: DRIFT_HELD_BRAKE_TICKS }, () => drive(1, true)), 1],
  ] as const) {
    const setup = createSetup(car, DRIFT_REFERENCE_SPEED)
    const inputs = [...prefix, ...Array.from({ length: DRIFT_SUSTAINED_TICKS }, () => drive(direction))]
    invalidGestures.push({ label, trace: summarize(simulate(setup.vehicle, setup.context, inputs, true).slice(prefix.length)) })
  }
  const profile = driftProfileTrace(car)
  const result = { car, profile, turnResults, speedResults, straightBrake, heldBrake, inputVariants, invalidGestures }
  console.log(`DRIFT_HANDLING_TRACE ${JSON.stringify(result)}`)
  expect([...turnResults.flatMap(turn => [turn.drift, turn.ordinary, turn.opposing, turn.release]),
    ...speedResults.map(result => result.trace), straightBrake, heldBrake,
    ...inputVariants.map(result => result.trace), ...invalidGestures.map(result => result.trace)]
    .every(trace => trace.finite)).toBe(true)
  expect(profile.retained).toBe(true)
  expect(profile.power.endSpeed).toBeGreaterThan(profile.power.startSpeed)
  expect(turnResults.every(turn => turn.signReversed)).toBe(true)
})
