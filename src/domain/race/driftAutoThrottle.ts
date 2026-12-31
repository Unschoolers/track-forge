import { clamp } from '@/domain/geometry/math'
import type { CarId } from '@/domain/model'
import type { DriftRun } from './driftRun'
import { DRIFT_TRACTION } from './driftTuning'
import type { DriverInput } from './raceState'

interface AutoThrottleProfile {
  readonly startSpeed: number
  readonly endSpeed: number
  readonly approach: number
  readonly sliding: number
}

// Speed is in simulation units per second. The two throttle fractions apply at
// the high end of the curve, with rear tire slip blending between them.
const profiles = {
  red: { startSpeed: 175, endSpeed: 235, approach: 0.4, sliding: 0.45 },
  blue: { startSpeed: 200, endSpeed: 260, approach: 0.5, sliding: 0.65 },
  green: { startSpeed: 205, endSpeed: 265, approach: 0.65, sliding: 0.9 },
  yellow: { startSpeed: 275, endSpeed: 290, approach: 0.6, sliding: 1 },
} as const satisfies Record<CarId, AutoThrottleProfile>

const HERMITE = { quadratic: 3, cubic: 2 } as const

function smoothStep(ratio: number): number {
  const t = clamp(ratio, 0, 1)
  return t * t * (HERMITE.quadratic - HERMITE.cubic * t)
}

/** Shape only the automatic gas request. Braking and the release gesture
 * stay with the tire solver. No course knowledge, speed cap or assist timer. */
export function applyDriftAutoThrottle({ driver }: DriftRun, input: DriverInput): DriverInput {
  const { startSpeed, endSpeed, approach, sliding } = profiles[driver.car]
  if (input.braking || input.throttle <= 0 || driver.speed <= startSpeed) return input
  const taper = smoothStep((driver.speed - startSpeed) / (endSpeed - startSpeed))
  const slip = smoothStep((driver.driftContact?.rearSlip ?? 0) / DRIFT_TRACTION.counterSlipRadians)
  const target = approach + (sliding - approach) * slip
  return { ...input, throttle: input.throttle * (1 - (1 - target) * taper) }
}
