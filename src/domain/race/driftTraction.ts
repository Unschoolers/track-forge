import { clamp } from '@/domain/geometry/math'
import type { CarId } from '@/domain/model'
import type { DriftCalibration } from './driftCalibration'
import { DRIFT_PROFILES, DRIFT_TRACTION } from './driftTuning'
import type { DriverInput, RaceVehicle } from './raceState'
import type { VehicleDynamicsParameters } from './vehicleDynamics'
import { steeringLimitAtSpeed, VEHICLE_DYNAMICS_TUNING, type CarPhysicsSpec, type VehicleDynamicsTuning } from './vehiclePhysicsConfig'

/** Brake gesture memory is independent of the rear tires' sliding contact. */
export interface DriftVehicle extends RaceVehicle {
  readonly driftContact?: {
    readonly heldSeconds: number
    readonly direction: number
    readonly sliding: boolean
    readonly rearSlip: number
  }
}

const SQUARED = 2
const CUBED = 3

/** The Drift rack already accounts for speed. Leave shared solver tuning untouched. */
let dynamics: VehicleDynamicsTuning | undefined

export function driftDynamics(): VehicleDynamicsTuning {
  dynamics ??= {
    ...VEHICLE_DYNAMICS_TUNING,
    steering: { ...VEHICLE_DYNAMICS_TUNING.steering, highSpeedReduction: 0 },
  }
  return dynamics
}

/** Soften the initial bite while preserving full brake pressure on a hold. */
export function driftBrakePressure(pressure: number, initialPressureScale: number): number {
  return pressure * (initialPressureScale + (1 - initialPressureScale) * pressure ** SQUARED)
}

/** Apply the Drift steering curve once, then blend into opposite lock. */
export function driftSteeringLimit(
  car: CarId, speedRatio: number, counter: number,
  { lockRadians, lowSpeedLockRadians }: Pick<DriftCalibration, 'lockRadians' | 'lowSpeedLockRadians'> = DRIFT_PROFILES[car],
): number {
  const normal = steeringLimitAtSpeed(lockRadians, speedRatio, DRIFT_TRACTION.highSpeedReduction, lowSpeedLockRadians)
  return normal + (DRIFT_TRACTION.counterLockRadians - normal) * counter
}

/** The loaded tire relaxes over distance as its contact patch rolls. Only
 * measured axle slip can load it. No stored slip is used to award points. */
function relaxedSlip(vehicle: DriftVehicle, input: DriverInput, slip: number, distance: number) {
  if (input.braking || input.throttle <= 0) return 0
  const length = DRIFT_PROFILES[vehicle.car].relaxationLength * clamp(input.throttle, 0, 1)
  const previous = vehicle.driftContact?.rearSlip ?? 0
  return Math.max(slip, previous * Math.exp(-distance / length))
}

export function rearTraction(
  vehicle: DriftVehicle, car: CarPhysicsSpec, input: DriverInput,
  velocity: { forward: number; sideways: number; distance: number }, release: boolean,
) {
  const { forward, sideways } = velocity
  if (!vehicle.grounded || forward <= 0 || (!release && !vehicle.driftContact?.sliding)) return undefined
  const axleVelocity = sideways - car.wheelbase * car.frontWeightBias * vehicle.yawRate
  const slip = Math.abs(Math.atan2(axleVelocity, forward))
  const rearSlip = relaxedSlip(vehicle, input, slip, velocity.distance)
  const rotating = Math.abs(vehicle.yawRate) * car.wheelbase > DRIFT_TRACTION.rotationSpeed
  if (!release && !rotating && Math.max(slip, rearSlip) <= DRIFT_TRACTION.contactSlipRadians) return undefined

  const transfer = Math.min(1, slip / DRIFT_TRACTION.counterSlipRadians)
  const counter = input.steering * axleVelocity > 0 ? transfer : 0
  const load = drivenLoad(input, forward, transfer, DRIFT_PROFILES[vehicle.car].drivenSlipRetention) * (1 - counter * DRIFT_TRACTION.counterGripReturn)
  return { slip, transfer, counter, load, rearSlip }
}

/** While steering crosses center, the powered rear axle still has lateral
 * slip. Lifting or regaining grip removes this contribution without a timer. */
function drivenLoad(input: DriverInput, forward: number, transfer: number, retention: number): number {
  const steering = clamp(Math.abs(input.steering), 0, 1)
  const throttle = clamp(input.throttle, 0, 1)
  const carry = retention * throttle * transfer * (1 - steering) ** SQUARED
  const demand = 1 - (1 - steering * throttle) ** CUBED * (1 - carry)
  return Math.min(1, forward / DRIFT_TRACTION.fullLoadSpeed) * demand
}

/** The tire solver still applies throttle and the existing top-speed limit. */
export function driftDriveScale(car: CarId, speedRatio: number): number {
  return 1 + DRIFT_PROFILES[car].lowSpeedPull * Math.max(0, 1 - speedRatio ** SQUARED)
}

export function driftParameters(
  stock: VehicleDynamicsParameters, vehicle: DriftVehicle, forward: number, traction: ReturnType<typeof rearTraction>,
  calibration: DriftCalibration,
): VehicleDynamicsParameters {
  const speedRatio = Math.abs(forward) / stock.maxSpeed
  const lock = driftSteeringLimit(vehicle.car, speedRatio, traction?.counter ?? 0, calibration)
  const engineAcceleration = stock.engineAcceleration * calibration.powerScale
  if (!traction) return { ...stock, maxSteerAngle: lock, lowSpeedSteerAngle: lock, engineAcceleration }
  const { load, slip, transfer } = traction
  const profile = DRIFT_PROFILES[vehicle.car]
  // Increasing tire slip restores rear authority. Fast entries need more yaw
  // damping, while throttle and steering continuously control the tire load.
  const slipLoad = Math.min(1, slip / DRIFT_TRACTION.peakSlipRadians)
  const rearGripScale = 1 - load * (DRIFT_TRACTION.initialGripLoss - calibration.gripRecovery * slipLoad ** CUBED)
  const speedLoad = Math.max(1, (vehicle.speed / DRIFT_TRACTION.dampingSpeed) ** SQUARED)
  const recovery = stock.recovery * (1 + (profile.yawDamping - 1) * load * speedLoad)
  const release = (stock.lateralStability ?? 1) * (1 - transfer) + DRIFT_TRACTION.releaseStability * transfer
  return { ...stock, maxSteerAngle: lock, lowSpeedSteerAngle: lock, recovery,
    engineAcceleration: engineAcceleration * driftDriveScale(vehicle.car, speedRatio),
    lateralStability: release * (1 - load) + DRIFT_TRACTION.slidingStability * load,
    driftAssist: { rearGripScale, yawRate: 0 } }
}
