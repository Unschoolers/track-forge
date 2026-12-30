import type { CarId } from '@/domain/model'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import { createSetup, drive, simulate, summarize, DRIFT_REFERENCE_SPEED, DRIFT_SUSTAINED_TICKS, DRIFT_TAP_TICKS } from './driftTrace'

const SECOND = Math.round(1 / RACE_TICK_SECONDS)
const POWER_ENTRY_SPEED = 130
const PARTIAL_THROTTLE = 0.6
const POWER_SECONDS = 0.5
const POWER_TICKS = Math.round(POWER_SECONDS / RACE_TICK_SECONDS)
const PARTIAL_STEER = 0.65

/** Keep centering time exclusively in the driver script. No second brake tap. */
export function driftSwitch(car: CarId, centerTicks = SECOND, throttle = 1) {
  const { vehicle, context } = createSetup(car, DRIFT_REFERENCE_SPEED)
  const entryTicks = DRIFT_TAP_TICKS + DRIFT_SUSTAINED_TICKS
  const inputs = [
    ...Array.from({ length: entryTicks }, (_, tick) => drive(-1, tick < DRIFT_TAP_TICKS)),
    ...Array.from({ length: centerTicks }, () => drive(0, false, throttle)),
    ...Array.from({ length: DRIFT_SUSTAINED_TICKS }, () => drive(1)),
  ]
  const frames = simulate(vehicle, context, inputs, true)
  return { left: frames.slice(0, entryTicks), center: frames.slice(entryTicks, entryTicks + centerTicks),
    right: frames.slice(entryTicks + centerTicks) }
}

export function driftPower(car: CarId) {
  const { vehicle, context } = createSetup(car, POWER_ENTRY_SPEED)
  const entry = DRIFT_TAP_TICKS + SECOND
  const frames = simulate(vehicle, context, Array.from({ length: entry + POWER_TICKS },
    (_, tick) => drive(1, tick < DRIFT_TAP_TICKS, tick < entry ? PARTIAL_THROTTLE : 1)), true)
  const start = frames[entry - 1]
  const end = frames.at(-1)
  if (!start || !end) throw new Error('Missing drift power samples')
  return { startSpeed: start.speed, endSpeed: end.speed, ...summarize(frames.slice(entry - 1)) }
}

export function driftProfileTrace(car: CarId) {
  const { left, center, right } = driftSwitch(car)
  const { vehicle, context } = createSetup(car, DRIFT_REFERENCE_SPEED)
  const partial = simulate(vehicle, context, Array.from({ length: left.length },
    (_, tick) => drive(-PARTIAL_STEER, tick < DRIFT_TAP_TICKS)), true)
  return {
    partial: summarize(partial), full: summarize(left),
    retained: [...center, ...right].every(frame => frame.driftContact?.sliding),
    centered: summarize(center), reversed: summarize(right), power: driftPower(car),
  }
}
