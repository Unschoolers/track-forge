import type { CarId } from '@/domain/carId'
import { applyDriftAutoThrottle } from '@/domain/race/driftAutoThrottle'
import { createDriftBuild, DEFAULT_DRIFT_BUILD, type DriftBuild } from '@/domain/race/driftBuild'
import { type Layout, normalizeDriftLayout, road } from '@/domain/race/driftLayouts'
import { type DriftRun, startDriftRun, stepDriftRun } from '@/domain/race/driftRun'
import { adaptiveDriftControls, type DriftControls } from './driftGarageInputs'

export const MIN_DRIFT_REFERENCE_PROFILES = 3
const MIDPOINT_RATIO = 0.5
const PEDALS = ['manual', 'auto'] as const
type Pedals = typeof PEDALS[number]

/** One feedback driver under one pedal mode. Counts across exclusions can overlap. */
export interface DriftReferenceTrial {
  readonly profile: string
  readonly pedals: Pedals
  readonly status: 'finished' | 'dnf'
  readonly brakeTaps: number
  readonly brakingTicks: number
  readonly gates: number
  readonly points: number
  readonly finishTicks: number | null
  readonly outOfBoundsTicks: number
  readonly detachedTicks: number
}

function driveTrial(initial: DriftRun, profile: DriftControls, pedals: Pedals): DriftReferenceTrial {
  const controls = profile.begin()
  let run = initial
  let outOfBoundsTicks = 0
  let detachedTicks = 0
  let brakeTaps = 0
  let brakingTicks = 0
  let wasBraking = false
  while (run.status === 'driving') {
    const input = controls(run)
    const applied = pedals === 'auto' ? applyDriftAutoThrottle(run, { ...input, throttle: 1 }) : input
    brakeTaps += Number(applied.braking && !wasBraking)
    brakingTicks += Number(applied.braking)
    wasBraking = applied.braking
    run = stepDriftRun(run, applied)
    outOfBoundsTicks += Number(!run.progress.inBounds)
    detachedTicks += Number(!run.progress.attached)
  }
  const { x, y, angle, vx, vy } = run.driver
  if (![x, y, angle, vx, vy, run.score.banked, run.progress.distance].every(Number.isFinite)) {
    throw new Error(`Non-finite Drift state under ${profile.name} with ${pedals} pedals`)
  }
  return {
    profile: profile.name, pedals, brakeTaps, brakingTicks, status: run.status, gates: run.progress.gate, points: run.score.banked,
    finishTicks: run.status === 'finished' ? run.ticks - 1 + (run.progress.finishFraction ?? 1) : null,
    outOfBoundsTicks, detachedTicks,
  }
}

function cleanScoringFinish(trial: DriftReferenceTrial): boolean {
  return trial.status === 'finished' && trial.points > 0 && trial.outOfBoundsTicks === 0 && trial.detachedTicks === 0
}

function summarizeReference(profiles: readonly DriftReferenceTrial[]) {
  const eligible = profiles.filter(cleanScoringFinish)
  const scores = eligible.map(trial => trial.points).sort((a, b) => a - b)
  const counts = {
    trials: profiles.length,
    eligible: scores.length,
    eligibleProfiles: new Set(eligible.map(trial => trial.profile)).size,
    dnf: profiles.filter(trial => trial.status === 'dnf').length,
    offCourse: profiles.filter(trial => trial.outOfBoundsTicks > 0).length,
    detached: profiles.filter(trial => trial.detachedTicks > 0).length,
    zeroScore: profiles.filter(trial => trial.points === 0).length,
  }
  const minPoints = scores[0]
  const maxPoints = scores.at(-1)
  const range = minPoints === undefined || maxPoints === undefined ? null : { minPoints, maxPoints }
  const reference = range && counts.eligibleProfiles >= MIN_DRIFT_REFERENCE_PROFILES ? { points: median(scores), ...range } : null
  return { counts, range, reference }
}

function median(scores: readonly number[]): number {
  const left = scores[Math.floor((scores.length - 1) * MIDPOINT_RATIO)]
  const right = scores[Math.floor(scores.length * MIDPOINT_RATIO)]
  if (left === undefined || right === undefined) throw new Error('Missing drift reference samples')
  return (left + right) * MIDPOINT_RATIO
}

export function simulateDriftReference(layout: Layout, car: CarId, build: DriftBuild = DEFAULT_DRIFT_BUILD) {
  const course = normalizeDriftLayout(layout)
  const selected = createDriftBuild(build)
  const initial = startDriftRun(road(course), car, course.laps, course.seconds, { build: selected })
  const profiles = adaptiveDriftControls.flatMap(profile => PEDALS.map(pedals => driveTrial(initial, profile, pedals)))
  return { car, build: selected, profiles, ...summarizeReference(profiles) }
}
