import { CAR_IDS as cars, asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { createRace } from '@/domain/race/raceFactory'
import { raceVehicleContext } from '@/domain/race/raceVehicleStepper'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import { DRIFT_BOOST_V1_RULES } from '@/domain/race/driftBoost'
import { resolveDriftCalibration } from '@/domain/race/driftCalibration'
import { stepDriftVehicle, stepVehicle } from '@/domain/race/vehiclePhysics'
import type { DriftVehicle } from '@/domain/race/driftTraction'
import type { DriverInput, RaceVehicle } from '@/domain/race/raceState'

const HALF_TURN_DEGREES = 180
const DEGREES_PER_RADIAN = HALF_TURN_DEGREES / Math.PI
const TRACE_DECIMAL_PLACES = 2
const TRACE_TIME_PLACES = 3
export const DRIFT_REFERENCE_SPEED = DRIFT_BOOST_V1_RULES.referenceSpeed
export const DRIFT_SLIP_THRESHOLD_DEGREES = DRIFT_BOOST_V1_RULES.minimumSlipAngleDegrees
export const DRIFT_HALF_TAP_TICKS = 3
export const DRIFT_TAP_TICKS = DRIFT_HALF_TAP_TICKS + DRIFT_HALF_TAP_TICKS
export const DRIFT_SUSTAINED_TICKS = 120
export const DRIFT_RELEASE_TICKS = 120
export const DRIFT_RECOVERY_TICKS = 90
const ENTRY_SPEEDS = { belowThreshold: 80, slow: 140, fast: 260 }
export const DRIFT_PROBE_SPEEDS = Object.values(ENTRY_SPEEDS)
export const DRIFT_STRAIGHT_BRAKE_TICKS = 30
export const DRIFT_HELD_BRAKE_TICKS = 60
export { cars }
type Context = ReturnType<typeof createSetup>['context']

export function createSetup(car: RaceVehicle['car'], speed: number) {
  const track = { ...createStarterTrack(asTrackId('drift-handling'), 1), environmentId: 'cityscape' as const }
  const race = createRace({ path: buildRoadPath(track.points, track.terrain), playerCar: car,
    difficulty: 'normal', laps: 1 })
  const player = race.vehicles.find(vehicle => vehicle.player)
  if (!player) throw new Error('Missing player vehicle')
  const vehicle: RaceVehicle = { ...player, angle: 0, vx: speed, vy: 0, speed,
    grounded: true, contactLoad: 1, currentSurface: 'street', surfaceGrip: 1 }
  const context = { ...raceVehicleContext(race, player), surface: 'street' as const,
    onRoad: true, onCurb: false, grade: 0, tangent: { x: 1, y: 0 } }
  return { vehicle, context }
}

function slip(vehicle: RaceVehicle): number {
  const forward = vehicle.vx * Math.cos(vehicle.angle) + vehicle.vy * Math.sin(vehicle.angle)
  const lateral = -vehicle.vx * Math.sin(vehicle.angle) + vehicle.vy * Math.cos(vehicle.angle)
  return Math.atan2(lateral, forward)
}

export function drive(steering: number, braking = false, throttle = 1): DriverInput {
  return { steering, throttle, braking }
}

export function simulate(start: RaceVehicle, context: Context, inputs: readonly DriverInput[], drift: boolean): DriftVehicle[] {
  let vehicle: DriftVehicle = start
  const calibration = drift ? resolveDriftCalibration(start.car) : undefined
  return inputs.map(input => {
    vehicle = calibration ? stepDriftVehicle(vehicle, input, context, RACE_TICK_SECONDS, calibration)
      : stepVehicle(vehicle, input, context, RACE_TICK_SECONDS)
    return vehicle
  })
}

export function summarize(vehicles: readonly RaceVehicle[]) {
  const angles = vehicles.map(slip)
  let longestSlipTicks = 0
  let currentSlipTicks = 0
  let startedSlip = false
  let regainSeconds: number | null = null
  for (const [index, angle] of angles.entries()) {
    if (Math.abs(angle) >= DRIFT_SLIP_THRESHOLD_DEGREES / DEGREES_PER_RADIAN) {
      startedSlip = true
      currentSlipTicks++
      longestSlipTicks = Math.max(longestSlipTicks, currentSlipTicks)
    } else {
      currentSlipTicks = 0
      if (startedSlip) regainSeconds ??= index * RACE_TICK_SECONDS
    }
  }
  return {
    maxSlipDegrees: round(Math.max(0, ...angles.map(Math.abs)) * DEGREES_PER_RADIAN, TRACE_DECIMAL_PLACES),
    longestSlipSeconds: round(longestSlipTicks * RACE_TICK_SECONDS, TRACE_TIME_PLACES),
    finalSlipDegrees: round((angles.at(-1) ?? 0) * DEGREES_PER_RADIAN, TRACE_DECIMAL_PLACES),
    regainSeconds: regainSeconds === null ? null : round(regainSeconds, TRACE_TIME_PLACES),
    finite: vehicles.every(vehicle => Number.isFinite(vehicle.angle + vehicle.vx + vehicle.vy)),
  }
}

function round(value: number, places: number): number {
  return Number(value.toFixed(places))
}
