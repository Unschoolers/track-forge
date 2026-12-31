import { isCarId, type CarId } from '@/domain/carId'
import { MAX_CUP_ROUNDS } from '@/domain/race/cupLineup'
import { createDriftBuild, type DriftBuild } from '@/domain/race/driftBuild'
import {
  DRIFT_LINE_RULES, MAX_DRIFT_LINE_BUDGET, driftLineCourseKey, replayDriftLine,
  type DriftCupCalibrationCourse, type DriftCupCalibrationMode, type DriftCupCalibrationReport,
  type DriftLinePedals, type DriftLineWitness,
} from '@/domain/race/driftLineEvidence'
import { evaluateDriftLineHoldout } from '@/domain/race/driftLineHoldout'
import { type Layout, normalizeDriftLayout } from '@/domain/race/driftLayouts'
import { adaptiveDriftControls, circuitTraces, sprintTraces, type DriftControls } from '../lanes/driftGarageInputs'
import { discoverDriftLine, type DriftLineSearchOptions } from '../lanes/driftLineSearch'
import { searchProfiles } from '../lanes/driftSearchProfiles'
import { driftReferencePresets, type ReferenceCourse } from './driftReferenceReport'

export interface DriftLineCalibrationOptions {
  readonly revision: string
  readonly car: CarId
  readonly build: DriftBuild
  /** Maximum attempts per course and pedal mode, excluding holdout replay. */
  readonly budget: number
}

type Search = (layout: Layout, car: CarId, build: DriftBuild, pedals: DriftLinePedals, options: DriftLineSearchOptions) =>
  Omit<DriftCupCalibrationMode, 'holdout'>
type Replay = typeof replayDriftLine
type Scope = Pick<DriftLineCalibrationOptions, 'car' | 'build'> & { readonly layout: Layout }

export function calibrationSeeds(layout: Layout): readonly DriftControls[] {
  const key = driftLineCourseKey(layout)
  const preset = driftReferencePresets.find(course => driftLineCourseKey(course.layout) === key)
  // Timed inputs only make sense on exactly the matching ordered geometry and clock.
  const fixed = preset?.id === 'sprint' ? sprintTraces : preset?.id === 'circuit' ? circuitTraces : []
  return [...fixed, ...adaptiveDriftControls, ...searchProfiles]
}

function verifyWitness(scope: Scope, pedals: DriftLinePedals, witness: DriftLineWitness, replay: Replay): void {
  const { layout, car, build } = scope
  const { points, finishTicks, gates, inputs } = witness
  const measured = replay(layout, car, build, pedals, inputs)
  if (!measured || points !== measured.points || finishTicks !== measured.finishTicks || gates !== measured.gates ||
      inputs.length !== Math.ceil(finishTicks)) throw new Error('Drift calibration witness failed exact replay')
}

interface CalibrationDependencies {
  readonly search: Search
  readonly replay: Replay
}

function calibrateMode(scope: Scope, pedals: DriftLinePedals, budget: number, seeds: readonly DriftControls[],
  { search, replay }: CalibrationDependencies): DriftCupCalibrationMode {
  const { layout, car, build } = scope
  const { attempts, best, bestSeedPoints, convergence } = search(layout, car, build, pedals, { budget, seeds })
  if (attempts !== budget || convergence.length !== budget) throw new Error('Incomplete Drift line search')
  if (best) verifyWitness(scope, pedals, best, replay)
  // Independent of selection: retain the winner even if a perturbed run scores more.
  return { attempts, best, bestSeedPoints, convergence, holdout: best ? evaluateDriftLineHoldout(scope, pedals, best.inputs, replay) : null }
}

function calibrateCourse(course: ReferenceCourse, options: DriftLineCalibrationOptions,
  dependencies: CalibrationDependencies): DriftCupCalibrationCourse {
  const layout = normalizeDriftLayout(course.layout)
  const { car, build, budget } = options
  const scope = { layout, car, build }
  const seeds = calibrationSeeds(layout)
  return {
    id: course.id, name: course.name, layout, courseKey: driftLineCourseKey(layout),
    manual: calibrateMode(scope, 'manual', budget, seeds, dependencies),
    auto: calibrateMode(scope, 'auto', budget, seeds, dependencies),
  }
}

function validateOptions(courses: readonly ReferenceCourse[], options: DriftLineCalibrationOptions): DriftLineCalibrationOptions {
  if (!courses.length || courses.length > MAX_CUP_ROUNDS) throw new RangeError('Invalid Drift calibration course count')
  if (!isCarId(options.car)) throw new TypeError('Invalid Drift calibration car')
  if (!Number.isInteger(options.budget) || options.budget < 1 || options.budget > MAX_DRIFT_LINE_BUDGET) {
    throw new RangeError(`Drift line budget must be between 1 and ${MAX_DRIFT_LINE_BUDGET}`)
  }
  if (!options.revision.trim()) throw new TypeError('Missing Drift calibration source revision')
  return { ...options, build: createDriftBuild(options.build) }
}

export function buildDriftLineCalibrationReport(courses: readonly ReferenceCourse[], options: DriftLineCalibrationOptions,
  search: Search = discoverDriftLine, replay: Replay = replayDriftLine): DriftCupCalibrationReport {
  const validated = validateOptions(courses, options)
  const { revision, car, build, budget } = validated
  return {
    version: 1, rules: DRIFT_LINE_RULES, revision, car, build, budget,
    courses: courses.map(course => calibrateCourse(course, validated, { search, replay })),
  }
}
