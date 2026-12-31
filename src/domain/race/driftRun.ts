import type { CarId } from '@/domain/model'
import type { RoadPath } from '@/domain/track/pathBuilder'
import { DRIFT_BOOST_V1_RULES, qualifies as qualifiesDrift } from './driftBoost'
import { createDriftBuild, DEFAULT_DRIFT_BUILD, type DriftBuild } from './driftBuild'
import {
  advanceDriftProgress, createDriftCourse, initialDriftProgress, recoverDriftProgress,
  type DriftCourse, type DriftProgress,
} from './driftCourse'
import { advanceDriftScore, initialDriftScore, type DriftScore } from './driftScoring'
import type { DriftVehicle } from './driftTraction'
import { resolveDriftCalibration, type DriftCalibration } from './driftCalibration'
import { RACE_TICK_SECONDS } from './raceEngine'
import { createRace } from './raceFactory'
import type { DriverInput } from './raceState'
import { getVehicleStepContext } from './trackContext'
import { stepDriftVehicle } from './vehiclePhysics'

export interface DriftRun {
  readonly course: DriftCourse
  readonly calibration: DriftCalibration
  readonly asphalt: ReturnType<typeof getVehicleStepContext>
  readonly start: DriftVehicle
  readonly driver: DriftVehicle
  readonly progress: DriftProgress
  readonly score: DriftScore
  readonly ticks: number
  readonly limitTicks: number
  readonly status: 'driving' | 'finished' | 'dnf'
}

interface DriftRunOptions {
  readonly reversed?: boolean
  readonly build?: DriftBuild
}

function onGate(course: DriftCourse, accepted: number, car: DriftVehicle): DriftVehicle {
  const gate = course.gates[accepted % (course.gates.length - 1)]
  if (!gate) throw new Error('Missing drift gate')
  return { ...car, x: gate.center.x, y: gate.center.y, angle: Math.atan2(gate.tangent.y, gate.tangent.x),
    currentSurface: 'street', onCurb: false, gridApproach: false }
}

export function startDriftRun(
  path: RoadPath, car: CarId, laps: number, seconds: number, { reversed = false, build = DEFAULT_DRIFT_BUILD }: DriftRunOptions = {},
): DriftRun {
  const course = createDriftCourse(path, laps, reversed)
  if (!Number.isSafeInteger(seconds) || seconds < 1) throw new RangeError('Invalid time limit')
  const race = createRace({ path, playerCar: car, routeKind: path.closed ? 'circuit' : 'point-to-point',
    difficulty: 'normal', laps: course.laps, reversed })
  const player = race.vehicles.find(vehicle => vehicle.player)
  if (!player) throw new Error('Missing drift driver')
  const calibration = resolveDriftCalibration(car, build === DEFAULT_DRIFT_BUILD ? build : createDriftBuild(build))
  const start = onGate(course, 0, player)
  // One flat slab, including the runoff. The cone corridor affects scoring alone.
  const asphalt = { ...getVehicleStepContext(path, start), onRoad: true, onCurb: false,
    grade: 0, surface: 'street' as const }
  return { course, calibration, asphalt, start, driver: start, progress: initialDriftProgress(course),
    score: initialDriftScore(), ticks: 0, limitTicks: Math.round(seconds / RACE_TICK_SECONDS), status: 'driving' }
}

function cancelledSlide(score: DriftScore, finished: boolean): DriftScore {
  return advanceDriftScore(score, { eligible: false, corner: 0, outOfBounds: false, recovered: true, finished })
}

export function recoverDriftRun(run: DriftRun): DriftRun {
  if (run.status !== 'driving') return run
  const driver = onGate(run.course, run.progress.gate, run.start)
  const progress = recoverDriftProgress(run.course, run.progress)
  return { ...run, driver, progress, score: cancelledSlide(run.score, false) }
}

function driftStatus(run: DriftRun, progress: DriftProgress): DriftRun['status'] {
  if (run.ticks + (progress.finishFraction ?? 1) >= run.limitTicks) return 'dnf'
  return progress.finished ? 'finished' : 'driving'
}

export function stepDriftRun(run: DriftRun, input: DriverInput): DriftRun {
  if (run.status !== 'driving') return run
  const driver = stepDriftVehicle(run.driver, input, run.asphalt, RACE_TICK_SECONDS, run.calibration)
  const progress = advanceDriftProgress(run.course, run.progress, run.driver, driver)
  const status = driftStatus(run, progress)
  const eligible = progress.advancing && qualifiesDrift({
    angle: driver.angle, vx: driver.vx, vy: driver.vy, grounded: driver.grounded,
    onRoad: progress.inBounds, collision: false, recovering: false, braking: driver.braking,
  }, DRIFT_BOOST_V1_RULES)
  const score = status === 'dnf' ? cancelledSlide(run.score, true) : advanceDriftScore(run.score, {
    eligible, corner: progress.corner, outOfBounds: !progress.inBounds, recovered: false, finished: status === 'finished',
  })
  return { ...run, ticks: run.ticks + 1, driver, progress, score, status }
}
