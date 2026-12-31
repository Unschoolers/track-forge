import { clamp, wrapAngleRadians } from '@/domain/geometry/math'

export interface LinePose {
  readonly x: number
  readonly y: number
  readonly vx: number
  readonly vy: number
  readonly angle: number
  readonly yawRate: number
}

const HEADING_GAIN = 2.5
const LATERAL_GAIN = 0.017
const YAW_RATE_GAIN = 0.22

/** Experimental feedback correction around a trajectory recorded from the solver. */
export function lineSteeringCorrection(target: LinePose, actual: LinePose): number {
  const follow = Math.atan2(target.vy, target.vx)
  const lateral = (target.y - actual.y) * Math.cos(follow) - (target.x - actual.x) * Math.sin(follow)
  return HEADING_GAIN * wrapAngleRadians(target.angle - actual.angle) +
    LATERAL_GAIN * lateral + YAW_RATE_GAIN * (target.yawRate - actual.yawRate)
}

export type SteeringEdit = (tick: number, steering: number) => number
type LineTrial = (edit: SteeringEdit) => number | null

const OFFSETS = [-0.12, 0.12] as const
const FRACTIONS = [0.2, 0.4, 0.6, 0.8] as const
const DISTURBANCE_TICKS = 6

function disturb(start: number, offset: number): SteeringEdit {
  return (tick, steering) => clamp(steering +
    (tick >= start && tick < start + DISTURBANCE_TICKS ? offset : 0), -1, 1)
}

/** Common localized steering sensitivity probe. Results measure deterministic trial
 * outcomes rather than an estimate of human success rates. */
export function probeLineSensitivity(trial: LineTrial, ticks: number) {
  if (!Number.isSafeInteger(ticks) || ticks < 1) throw new RangeError('Line sensitivity requires a positive tick count')
  const results = FRACTIONS.flatMap(fraction =>
    OFFSETS.map(offset => trial(disturb(Math.round(fraction * ticks), offset))))
  return {
    trials: results.length,
    finishes: results.filter(result => result !== null).length,
    results,
  }
}
