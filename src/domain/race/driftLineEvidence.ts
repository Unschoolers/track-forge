import type { CarId } from '@/domain/carId'
import { applyDriftAutoThrottle } from './driftAutoThrottle'
import type { DriftBuild } from './driftBuild'
import { type Layout, normalizeDriftLayout, road } from './driftLayouts'
import { type DriftRun, startDriftRun, stepDriftRun } from './driftRun'
import type { Vector2 } from '@/domain/model'

export const DRIFT_LINE_RULES = 'drift-clean-line-v1'
export const MAX_DRIFT_LINE_BUDGET = 2000
export const DRIFT_LINE_HOLDOUT_COUNT = 12
export const MAX_DRIFT_LINE_INPUTS = 18_000

export type DriftLinePedals = 'manual' | 'auto'
/** Requested inputs; automatic acceleration is applied by the production solver. */
export type DriftLineInput = readonly [steering: number, throttle: 0 | 1, braking: boolean]

export interface DriftLineResult {
  readonly points: number
  readonly finishTicks: number
  readonly gates: number
}

export interface DriftLineWitness extends DriftLineResult {
  readonly inputs: readonly DriftLineInput[]
}

export interface DriftLineHoldout {
  readonly points: readonly number[]
  readonly mean: number
  readonly finishes: number
}

export interface DriftCupCalibrationMode {
  readonly attempts: number
  readonly bestSeedPoints: number | null
  readonly convergence: readonly number[]
  readonly best: DriftLineWitness | null
  readonly holdout: DriftLineHoldout | null
}

export interface DriftCupCalibrationCourse {
  readonly id: string
  readonly name: string
  readonly layout: Layout
  readonly courseKey: string
  readonly manual: DriftCupCalibrationMode
  readonly auto: DriftCupCalibrationMode
}

export interface DriftCupCalibrationReport {
  readonly version: 1
  readonly rules: typeof DRIFT_LINE_RULES
  readonly revision: string
  readonly car: CarId
  readonly build: DriftBuild
  readonly budget: number
  readonly courses: readonly DriftCupCalibrationCourse[]
}

/** Same canonical geometry/rules payload as the existing SHA-256 QA fingerprint.
 * Start, direction, time limit and lap changes invalidate evidence. Art does not. */
export function driftLineCourseKey({ routeKind, laps, seconds, points }: Layout): string {
  return JSON.stringify([routeKind, laps, seconds, points.map(({ x, y }) => [x, y])])
}

export function validDriftLineInput(input: unknown, pedals: DriftLinePedals): input is DriftLineInput {
  if (!Array.isArray(input) || input.length !== 3) return false
  const [steering, throttle, braking] = input
  return typeof steering === 'number' && Number.isFinite(steering) && Math.abs(steering) <= 1 &&
    (throttle === 1 || (pedals === 'manual' && throttle === 0)) && typeof braking === 'boolean'
}

interface ReplayScope { layout: Layout; car: CarId; build: DriftBuild; pedals: DriftLinePedals }

function cleanTick(run: DriftRun): boolean {
  return run.progress.attached && run.progress.inBounds && run.status !== 'dnf'
}

function playLine({ layout, car, build, pedals }: ReplayScope, inputs: readonly DriftLineInput[], observe?: (run: DriftRun) => void): DriftRun | null {
  const course = normalizeDriftLayout(layout)
  let run = startDriftRun(road(course), car, course.laps, course.seconds, { build })
  if (inputs.length > run.limitTicks || !inputs.every(input => validDriftLineInput(input, pedals))) return null
  observe?.(run)
  for (const [steering, throttle, braking] of inputs) {
    const request = { steering, throttle, braking }
    run = stepDriftRun(run, pedals === 'auto' ? applyDriftAutoThrottle(run, request) : request)
    if (!cleanTick(run)) return null
    observe?.(run)
    if (run.status === 'finished') break
  }
  return run.status === 'finished' && run.score.banked > 0 ? run : null
}

/** Re-simulate independently from GO, never trusting a submitted pose or score.
 * A perturbation may finish before the requested trace ends. A stored witness
 * must instead end exactly on the finish tick (checked by the report decoder). */
export function replayDriftLine(layout: Layout, car: CarId, build: DriftBuild, pedals: DriftLinePedals,
  inputs: readonly DriftLineInput[]): DriftLineResult | null {
  const run = playLine({ layout, car, build, pedals }, inputs)
  if (!run) return null
  return { points: run.score.banked, finishTicks: run.ticks - 1 + (run.progress.finishFraction ?? 1), gates: run.progress.gate }
}

const PREVIEW_SAMPLES = 240

/** Visual evidence derived from accepted requested inputs, not submitted coordinates. */
export function previewDriftLine(scope: ReplayScope, inputs: readonly DriftLineInput[]): readonly Vector2[] {
  const samples: Vector2[] = []
  const stride = Math.max(1, Math.ceil(inputs.length / PREVIEW_SAMPLES))
  const run = playLine(scope, inputs, ({ ticks, driver, status }) => {
    if (ticks % stride === 0 || status === 'finished') samples.push({ x: driver.x, y: driver.y })
  })
  return run ? samples : []
}
