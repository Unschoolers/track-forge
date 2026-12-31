import { isCarId } from '@/domain/carId'
import { MAX_CUP_ROUNDS } from './cupLineup'
import { createDriftBuild } from './driftBuild'
import { normalizeDriftLayout, type Layout } from './driftLayouts'
import {
  DRIFT_LINE_HOLDOUT_COUNT, DRIFT_LINE_RULES, MAX_DRIFT_LINE_BUDGET, MAX_DRIFT_LINE_INPUTS,
  driftLineCourseKey, replayDriftLine, validDriftLineInput,
  type DriftCupCalibrationCourse, type DriftCupCalibrationMode, type DriftCupCalibrationReport,
  type DriftLineHoldout, type DriftLinePedals, type DriftLineWitness,
} from './driftLineEvidence'
import { evaluateDriftLineHoldout } from './driftLineHoldout'
import { validCupDisplayTitle } from './weeklyCupConfiguration'
import { DRIFT_DRAFT_KIND, MAX_DRIFT_CALIBRATION_BYTES } from './driftCupPrivateDraft'

type VerificationStep = 'manual' | 'auto'
type Notify = (names: readonly string[], index: number, step: VerificationStep) => void

type Scope = Pick<DriftCupCalibrationReport, 'car' | 'build' | 'budget'> & { layout: Layout }

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid calibration record.')
  return value as Record<string, unknown>
}

function integer(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max)
    throw new Error('Invalid calibration count or score.')
  return value
}

function nonempty(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error('Invalid calibration identifier.')
  return value
}

function scoreList(value: unknown, count: number): number[] {
  if (!Array.isArray(value) || value.length !== count) throw new Error('Invalid calibration samples.')
  return value.map(point => integer(point, 0))
}

// Offline reports cross JS engines. The fractional crossing can differ by
// a few floating-point units. Never relax score, gates or whole tick count.
const FRACTION_TOLERANCE = 1e-9
function sameFinish(expected: unknown, observed: number) {
  return typeof expected === 'number' && Math.ceil(expected) === Math.ceil(observed) &&
    Math.abs(expected - observed) <= FRACTION_TOLERANCE
}

function readWitness(value: unknown, scope: Scope, pedals: DriftLinePedals): DriftLineWitness | null {
  if (value === null) return null
  const { points, finishTicks, gates, inputs } = record(value)
  if (!Array.isArray(inputs) || inputs.length > MAX_DRIFT_LINE_INPUTS ||
      !inputs.every(input => validDriftLineInput(input, pedals))) throw new Error('Invalid Drift control witness.')
  const observed = replayDriftLine(scope.layout, scope.car, scope.build, pedals, inputs)
  if (!observed || observed.points !== points || !sameFinish(finishTicks, observed.finishTicks) || observed.gates !== gates ||
      inputs.length !== Math.ceil(observed.finishTicks)) throw new Error('Drift witness does not reproduce its claimed clean finish.')
  return { ...observed, inputs }
}

function readHoldout(value: unknown, scope: Scope, pedals: DriftLinePedals, best: DriftLineWitness | null): DriftLineHoldout | null {
  if (!best) {
    if (value !== null) throw new Error('Holdout has no winning line.')
    return null
  }
  const { points, mean, finishes } = record(value)
  const scores = scoreList(points, DRIFT_LINE_HOLDOUT_COUNT)
  const observed = evaluateDriftLineHoldout(scope, pedals, best.inputs)
  if (observed.mean !== mean || observed.finishes !== finishes ||
      observed.points.some((score, index) => score !== scores[index])) throw new Error('Drift holdout does not reproduce.')
  return observed
}

function readMode(value: unknown, scope: Scope, pedals: DriftLinePedals): DriftCupCalibrationMode {
  const row = record(value)
  const attempts = integer(row.attempts, scope.budget, scope.budget)
  const best = readWitness(row.best, scope, pedals)
  const peak = best?.points ?? 0
  const bestSeedPoints = row.bestSeedPoints === null ? null : integer(row.bestSeedPoints, 0, peak)
  const convergence = scoreList(row.convergence, attempts)
  if (convergence.at(-1) !== peak || convergence.some((score, i) => score < (convergence[i - 1] ?? 0)))
    throw new Error('Invalid Drift search convergence.')
  const holdout = readHoldout(row.holdout, scope, pedals, best)
  return { attempts, bestSeedPoints, convergence, best, holdout }
}

function readCourse(value: unknown, scope: Pick<Scope, 'car' | 'build' | 'budget'>, checked: (step: VerificationStep) => void): DriftCupCalibrationCourse {
  const row = record(value)
  const layout = normalizeDriftLayout(row.layout)
  const courseKey = driftLineCourseKey(layout)
  if (row.courseKey !== courseKey) throw new Error('Drift course geometry or rules changed.')
  const context = { ...scope, layout }
  const manual = readMode(row.manual, context, 'manual')
  checked('manual')
  const auto = readMode(row.auto, context, 'auto')
  checked('auto')
  return { id: nonempty(row.id, 120), name: nonempty(row.name, 120), layout, courseKey,
    manual, auto }
}

/** Heavy import preflight. Run offline or in the Studio's worker, never during a race.
 * This validates reproducible evidence, not completeness of the search or live Cup eligibility. */
export function validateDriftCupCalibration(value: unknown, notify?: Notify): DriftCupCalibrationReport {
  const row = record(value)
  if (row.version !== 1 || row.rules !== DRIFT_LINE_RULES || !isCarId(row.car))
    throw new Error('Unsupported Drift calibration version or car.')
  const { car } = row
  const revision = nonempty(row.revision, 160)
  const build = createDriftBuild(row.build)
  const budget = integer(row.budget, 1, MAX_DRIFT_LINE_BUDGET)
  if (!Array.isArray(row.courses) || row.courses.length < 1 || row.courses.length > MAX_CUP_ROUNDS)
    throw new Error('Drift calibration must contain 1–12 rounds.')
  const names = row.courses.map(course => nonempty(record(course).name, 120))
  const courses = row.courses.map((course, index) => readCourse(course, { car, build, budget }, step => notify?.(names, index, step)))
  if (new Set(courses.map(course => course.id)).size !== courses.length) throw new Error('Duplicate Drift course identifier.')
  return { version: 1, rules: DRIFT_LINE_RULES, revision, car, build, budget, courses }
}

export function readDriftCupStudioFile(raw: string, notify?: Notify): { title: string; calibration: DriftCupCalibrationReport } {
  if (raw.length > MAX_DRIFT_CALIBRATION_BYTES) throw new Error('Drift calibration file is too large.')
  const value = record(JSON.parse(raw))
  if (value.kind !== DRIFT_DRAFT_KIND) return { title: '', calibration: validateDriftCupCalibration(value, notify) }
  if (value.version !== 1 || !validCupDisplayTitle(value.title)) throw new Error('Invalid private Drift Cup title or version.')
  return { title: value.title, calibration: validateDriftCupCalibration(value.calibration, notify) }
}

