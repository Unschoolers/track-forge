import type { DriverInput, RaceVehicle } from './raceState'
import type { CarPhysicsSpec } from './vehiclePhysicsConfig'

/** Brake gesture memory is independent of the rear tires' sliding contact. */
export interface DriftVehicle extends RaceVehicle {
  readonly driftContact?: {
    readonly heldSeconds: number
    readonly direction: number
    readonly sliding: boolean
  }
}

const TRACTION = {
  contactSlipRadians: 0.012,
  rotationSpeed: 5,
  steeringLock: 0.65,
  fullLoadSpeed: 130,
  peakSlipRadians: 0.9,
  initialGripLoss: 0.9,
  gripRecovery: 0.6,
  stabilityLoss: 0.98,
} as const

/** Rear tire slip includes rotation about the centre of mass. At low slip and
 * after lifting or counter-steering the tires can carry lateral force again. */
export function rearTraction(
  vehicle: DriftVehicle, car: CarPhysicsSpec, input: DriverInput,
  velocity: { forward: number; sideways: number }, release: boolean,
) {
  const { forward, sideways } = velocity
  const { steering, throttle } = input
  const axleVelocity = sideways - car.wheelbase * car.frontWeightBias * vehicle.yawRate
  const rearSlip = Math.abs(Math.atan2(axleVelocity, forward))
  const moving = vehicle.grounded && forward > 0
  const rotating = Math.abs(vehicle.yawRate) * car.wheelbase > TRACTION.rotationSpeed
  const slipping = rearSlip > TRACTION.contactSlipRadians || rotating
  const sliding = moving && (release || (vehicle.driftContact?.sliding === true && slipping))
  if (!sliding) return { sliding, rearGripScale: 1, stability: 1 }

  const drive = Math.max(0, Math.min(1, throttle))
  const lock = Math.min(1, Math.abs(steering) / TRACTION.steeringLock)
  const loading = Math.min(1, forward / TRACTION.fullLoadSpeed) * drive * lock
  // Let the tires progressively recover as slip consumes the available
  // longitudinal force. Only the bicycle model produces yaw and velocity.
  const slipLoad = Math.min(1, rearSlip / TRACTION.peakSlipRadians)
  const rearGripScale = 1 - loading * (TRACTION.initialGripLoss - TRACTION.gripRecovery * slipLoad)
  const stability = 1 - loading * TRACTION.stabilityLoss
  return { sliding, rearGripScale, stability }
}
