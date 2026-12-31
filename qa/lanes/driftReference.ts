import type { CarId } from '@/domain/carId'
import { applyDriftAutoThrottle } from '@/domain/race/driftAutoThrottle'
import { createDriftBuild, DEFAULT_DRIFT_BUILD, type DriftBuild } from '@/domain/race/driftBuild'
import { type Layout, normalizeDriftLayout, road } from '@/domain/race/driftLayouts'
import { type DriftRun, startDriftRun, stepDriftRun } from '@/domain/race/driftRun'
import { adaptiveDriftControls, type DriftControls } from './driftGarageInputs'

export const MIN_DRIFT_REFERENCE_PROFILES = 3
const MIDPOINT_RATIO = 0.5
export const PEDALS = ['manual', 'auto'] as const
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

function advanceDriver(run: DriftRun, controls: ReturnType<DriftControls['begin']>, pedals: Pedals) {
  const input = controls(run)
  return pedals === 'auto' ? applyDriftAutoThrottle(run, { ...input, throttle: 1 }) : input
}

function assertFinite(run: DriftRun, profile: DriftControls, pedals: Pedals) {
  const { x, y, angle, vx, vy } = run.driver
  if (![x, y, angle, vx, vy, run.score.banked, run.progress.distance].every(Number.isFinite)) {
    throw new Error(`Non-finite Drift state under ${profile.name} with ${pedals} pedals`)
  }
}

function driveTrial(initial: DriftRun, profile: DriftControls, pedals: Pedals): DriftReferenceTrial
function driveTrial(initial: DriftRun, profile: DriftControls, pedals: Pedals, cleanOnly: true): DriftReferenceTrial | null
function driveTrial(initial: DriftRun, profile: DriftControls, pedals: Pedals, cleanOnly = false): DriftReferenceTrial | null {
  const controls = profile.begin()
  let run = initial
  let outOfBoundsTicks = 0
  let detachedTicks = 0
  let brakeTaps = 0
  let brakingTicks = 0
  let wasBraking = false
  while (run.status === 'driving') {
    const applied = advanceDriver(run, controls, pedals)
    brakeTaps += Number(applied.braking && !wasBraking)
    brakingTicks += Number(applied.braking)
    wasBraking = applied.braking
    run = stepDriftRun(run, applied)
    outOfBoundsTicks += Number(!run.progress.inBounds)
    detachedTicks += Number(!run.progress.attached)
    if (cleanOnly && (outOfBoundsTicks || detachedTicks)) {
      assertFinite(run, profile, pedals)
      return null
    }
  }
  assertFinite(run, profile, pedals)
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

export function median(scores: readonly number[]): number {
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

export interface DriftMeasurement {
  readonly build: DriftBuild
  readonly manual: readonly number[]
  readonly auto: readonly number[]
}

// Off-course attempts can never qualify. Charge them zero and stop at the first violation.
// The original reference mode still records every tick, including recoveries and DNFs.
function cleanPoints(run: DriftRun, profile: DriftControls, pedals: Pedals): number {
  const trial = driveTrial(run, profile, pedals, true)
  return trial && cleanScoringFinish(trial) ? trial.points : 0
}

export function measureDriftBuilds(layout: Layout, car: CarId, builds: readonly DriftBuild[],
  drivers: readonly DriftControls[] = adaptiveDriftControls): DriftMeasurement[] {
  const course = normalizeDriftLayout(layout)
  const path = road(course)
  return builds.map(candidate => {
    const build = createDriftBuild(candidate)
    const initial = startDriftRun(path, car, course.laps, course.seconds, { build })
    return {
      build,
      manual: drivers.map(profile => cleanPoints(initial, profile, 'manual')),
      auto: drivers.map(profile => cleanPoints(initial, profile, 'auto')),
    }
  })
}
