import type { Vector2 } from '@/domain/model'
import {
  LOW_SPEED_BRAKE_CORNER,
  brakeCornerResponseAtSpeed,
  type BrakeCornerResponse,
  VEHICLE_DYNAMICS_TUNING,
  steeringLimitAtSpeed,
  type VehicleDynamicsTuning,
} from '@/domain/race/vehiclePhysicsConfig'

export interface VehicleDynamicsState {
  readonly angle: number
  readonly vx: number
  readonly vy: number
  readonly yawRate: number
}

export interface VehicleDynamicsControl {
  readonly steering: number
  readonly throttle: number
  readonly braking: boolean
  readonly brakePressure?: number
}

export interface VehicleDynamicsParameters {
  readonly mass: number
  readonly wheelbase: number
  readonly centerOfMassHeight: number
  readonly yawInertia: number
  readonly frontWeightBias: number
  readonly cornerStiffness: number
  readonly brakeForce: number
  readonly brakingTractionScale?: number
  readonly brakeStabilityScale?: number | undefined
  readonly lowSpeedBrakeCornerReserve?: number
  readonly brakeCornerResponse?: BrakeCornerResponse | undefined
  /** Chassis-specific lateral stability, supplied with surface traction blending. */
  readonly lateralStability?: number
  readonly recovery: number
  /** Temporary arcade handbrake assist; omitted for ordinary driving. */
  readonly driftAssist?: { readonly rearGripScale: number; readonly yawRate: number } | undefined
  /** Speed target for drive and drag, which can change at terrain boundaries. */
  readonly maxSpeed: number
  /** Stock steering reference when engine power is temporarily assisted. */
  readonly steeringReferenceSpeed?: number | undefined
  /** Separate numerical limit before the integration headroom is applied. */
  readonly safetySpeed?: number | undefined
  /** Absolute longitudinal cap, overriding normal integration headroom when set. */
  readonly absoluteSpeedLimit?: number | undefined
  readonly accelerationMultiplier?: number | undefined
  readonly engineAcceleration: number
  readonly maxSteerAngle: number
  readonly lowSpeedSteerAngle?: number | undefined
  readonly grip: number
  readonly brakeGrip: number
  readonly rollingResistance: number
  readonly aerodynamicResistance: number
}

export interface VehicleDynamicsEnvironment {
  /** Signed road angle along `roadTangent`, in radians. */
  readonly grade: number
  readonly roadTangent: Vector2
  /** Normalized tire load. Zero means the car is airborne. */
  readonly contactLoad: number
}

export interface VehicleDynamicsResult extends VehicleDynamicsState {
  readonly speed: number
  readonly lateralSpeed: number
  readonly longitudinalSpeed: number
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value))
}

function finiteOr(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback
}

function softLimit(value: number, limit: number): number {
  if (limit <= 0) return 0
  return Math.tanh(value / limit) * limit
}

/** Brake quality changes rear tire authority and yaw recovery only while braking. */
function brakeStabilityAtPressure(parameters: VehicleDynamicsParameters, pressure: number): number {
  return 1 + (finiteOr(parameters.brakeStabilityScale ?? 1, 1) - 1) * pressure
}

function resolveBrakeCornerResponse(parameters: VehicleDynamicsParameters, pressure: number, steering: number, longitudinal: number): number {
  if (!parameters.brakeCornerResponse || !(pressure > 0) || steering === 0) return 1
  return 1 + (brakeCornerResponseAtSpeed(parameters.brakeCornerResponse, Math.abs(longitudinal)) - 1) *
    pressure * Math.abs(steering)
}

function createDynamicsFrame(
  state: VehicleDynamicsState, control: VehicleDynamicsControl, parameters: VehicleDynamicsParameters,
  environment: VehicleDynamicsEnvironment, { deltaSeconds, tuning }: { deltaSeconds: number; tuning: VehicleDynamicsTuning },
) {
  const dt = clamp(
    finiteOr(deltaSeconds),
    0,
    Math.max(0, tuning.integration.maximumDeltaSeconds),
  )
  const angle = finiteOr(state.angle)
  const headingX = Math.cos(angle)
  const headingY = Math.sin(angle)
  const longitudinal =
    finiteOr(state.vx) * headingX + finiteOr(state.vy) * headingY
  const lateral =
    -finiteOr(state.vx) * headingY + finiteOr(state.vy) * headingX
  const yawRate = finiteOr(state.yawRate)
  const maxSpeed = Math.max(1, parameters.maxSpeed)
  const speedRatio = clamp(
    Math.abs(longitudinal) / maxSpeed,
    0,
    Math.max(1, tuning.integration.maximumSpeedFactor),
  )
  const throttle = clamp(finiteOr(control.throttle), 0, 1)
  const steeringInput = clamp(finiteOr(control.steering), -1, 1)
  const contactLoad = clamp(
    finiteOr(environment.contactLoad, 1),
    0,
    tuning.forces.maximumContactLoad,
  )
  const longitudinalGripAcceleration =
    tuning.forces.gravityAcceleration *
    Math.max(tuning.forces.minimumGrip, parameters.grip) *
    contactLoad
  const lateralGripAcceleration =
    longitudinalGripAcceleration *
    Math.max(0, tuning.forces.lateralGripScale)

  return { dt, angle, headingX, headingY, longitudinal, lateral, yawRate, maxSpeed, speedRatio, throttle, steeringInput, contactLoad, longitudinalGripAcceleration, lateralGripAcceleration }
}
type DynamicsFrame = ReturnType<typeof createDynamicsFrame>

function longitudinalForces(frame: DynamicsFrame, control: VehicleDynamicsControl, parameters: VehicleDynamicsParameters, environment: VehicleDynamicsEnvironment, tuning: VehicleDynamicsTuning) {
  const { headingX, headingY, longitudinal, speedRatio, throttle, contactLoad, longitudinalGripAcceleration } = frame
  // Engine force is expressed against a common reference mass so a physically
  // heavier car carries more inertia instead of receiving free acceleration.
  const driveAcceleration =
    parameters.engineAcceleration *
    Math.max(0, finiteOr(parameters.accelerationMultiplier ?? 1, 1)) *
    (tuning.forces.referenceMass / Math.max(1, parameters.mass)) *
    throttle *
    contactLoad *
    Math.max(0, 1 - speedRatio * speedRatio)
  const pressure = clamp(finiteOr(control.brakePressure ?? Number(control.braking)), 0, 1)
  const brakeTractionScale =
    Math.max(0, tuning.forces.brakingTractionScale) *
    Math.max(0, finiteOr(parameters.brakingTractionScale ?? 1, 1))
  const brakeAcceleration = pressure * Math.min(
    (parameters.brakeForce / Math.max(1, parameters.mass)) *
      parameters.brakeGrip * contactLoad,
    longitudinalGripAcceleration * tuning.forces.brakeGripUsage,
  ) * brakeTractionScale
  const direction =
    longitudinal > tuning.integration.directionDeadzone
      ? 1
      : longitudinal < -tuning.integration.directionDeadzone
        ? -1
        : 0
  const rollingAcceleration =
    parameters.rollingResistance * direction * contactLoad
  const aerodynamicAcceleration =
    parameters.aerodynamicResistance *
    speedRatio *
    speedRatio *
    direction
  const tangentLength = Math.max(
    0.000_1,
    Math.hypot(environment.roadTangent.x, environment.roadTangent.y),
  )
  const gradeAlignment =
    (headingX * environment.roadTangent.x +
      headingY * environment.roadTangent.y) /
    tangentLength
  const gravityAcceleration =
    -tuning.forces.gravityAcceleration *
    Math.sin(
      clamp(
        finiteOr(environment.grade),
        -tuning.forces.maximumGrade,
        tuning.forces.maximumGrade,
      ),
    ) *
    gradeAlignment *
    contactLoad
  const longitudinalAcceleration =
    driveAcceleration -
    brakeAcceleration * direction -
    rollingAcceleration -
    aerodynamicAcceleration +
    gravityAcceleration

  return { pressure, brakeTractionScale, brakeAcceleration, longitudinalAcceleration }
}
type LongitudinalForces = ReturnType<typeof longitudinalForces>

function axleCapacities(frame: DynamicsFrame, forces: LongitudinalForces, parameters: VehicleDynamicsParameters, tuning: VehicleDynamicsTuning) {
  const { steeringInput, longitudinal, longitudinalGripAcceleration, lateralGripAcceleration } = frame
  const { brakeTractionScale, brakeAcceleration, longitudinalAcceleration } = forces
  const weightTransfer =
    (-longitudinalAcceleration * parameters.centerOfMassHeight) /
    (Math.max(1, parameters.wheelbase) *
      Math.max(0.001, tuning.forces.gravityAcceleration))
  const frontLoad = clamp(
    parameters.frontWeightBias + weightTransfer,
    tuning.loadTransfer.minimumFrontLoad,
    tuning.loadTransfer.maximumFrontLoad,
  )
  const rearLoad = 1 - frontLoad
  const brakeUsage = clamp(
    brakeAcceleration / Math.max(0.001, longitudinalGripAcceleration * brakeTractionScale),
    0,
    tuning.forces.maximumBrakeUsage,
  )
  const cornerReserve = clamp(parameters.lowSpeedBrakeCornerReserve ?? 0, 0, 1) *
    Math.abs(steeringInput) * clamp(
      (LOW_SPEED_BRAKE_CORNER.fadeOutSpeed - Math.abs(longitudinal)) /
        (LOW_SPEED_BRAKE_CORNER.fadeOutSpeed - LOW_SPEED_BRAKE_CORNER.fullReserveSpeed),
      0, 1,
    )
  // Arcade reserve restores lateral authority at crawl speed without changing
  // longitudinal service brakes or high-speed cornering.
  const cornerBrakeUsage = brakeUsage * (1 - cornerReserve)
  const lateralBudget = Math.sqrt(
    Math.max(
      tuning.forces.minimumLateralBudget,
      1 - cornerBrakeUsage * cornerBrakeUsage,
    ),
  )
  const frontCapacity =
    lateralGripAcceleration * frontLoad * lateralBudget
  const rearCapacity =
    lateralGripAcceleration * rearLoad * lateralBudget *
    clamp(parameters.driftAssist?.rearGripScale ?? 1, 0, 1) *
    brakeStabilityAtPressure(parameters, forces.pressure)

  return { frontLoad, rearLoad, frontCapacity, rearCapacity }
}
type AxleCapacities = ReturnType<typeof axleCapacities>

function lateralForces(frame: DynamicsFrame, forces: LongitudinalForces, axles: AxleCapacities, parameters: VehicleDynamicsParameters, tuning: VehicleDynamicsTuning) {
  const { steeringInput, speedRatio, longitudinal, lateral, yawRate, lateralGripAcceleration, contactLoad } = frame
  const { pressure } = forces
  const { frontLoad, rearLoad, frontCapacity, rearCapacity } = axles
  const steeringSpeedRatio = parameters.steeringReferenceSpeed === undefined ? speedRatio : clamp(
    Math.abs(longitudinal) / Math.max(1, parameters.steeringReferenceSpeed),
    0, Math.max(1, tuning.integration.maximumSpeedFactor),
  )
  const steerAngle = steeringInput * steeringLimitAtSpeed(
    parameters.maxSteerAngle,
    steeringSpeedRatio,
    tuning.steering.highSpeedReduction,
    parameters.lowSpeedSteerAngle,
  )
  const frontAxle = parameters.wheelbase * (1 - parameters.frontWeightBias)
  const rearAxle = parameters.wheelbase * parameters.frontWeightBias
  const tireSpeed = Math.max(
    tuning.steering.minimumTireSpeed,
    Math.abs(longitudinal),
  )
  const frontSlip =
    Math.atan2(lateral + frontAxle * yawRate, tireSpeed) - steerAngle
  const rearSlip = Math.atan2(
    lateral - rearAxle * yawRate,
    tireSpeed,
  )
  const linearTireResponse = clamp(
    Math.abs(longitudinal) /
      Math.max(0.001, tuning.steering.fullTireResponseSpeed),
    0,
    1,
  )
  // Preserve zero tire authority at rest and the original full-speed response.
  // A concave curve gives rolling cars more authority during tight manoeuvres.
  const tireResponse = linearTireResponse * (1 +
    clamp(tuning.steering.lowSpeedResponseGain, 0, 1) * (1 - linearTireResponse))
  // Blend the calibrated arcade tire response continuously with brake pressure
  // and steering; neither coasting nor straight-line braking is affected.
  const cornerResponse = resolveBrakeCornerResponse(parameters, pressure, steeringInput, longitudinal)
  const frontLateralAcceleration =
    softLimit(
      -frontSlip *
        parameters.cornerStiffness *
        lateralGripAcceleration *
        frontLoad,
      frontCapacity,
    ) * tireResponse * cornerResponse
  const rearLateralAcceleration =
    softLimit(
      -rearSlip *
        parameters.cornerStiffness *
        lateralGripAcceleration *
        rearLoad,
      rearCapacity,
    ) * tireResponse * cornerResponse
  const lateralAcceleration =
    frontLateralAcceleration + rearLateralAcceleration
  const tireYawAcceleration =
    (parameters.mass *
      (frontAxle * frontLateralAcceleration * Math.cos(steerAngle) -
        rearAxle * rearLateralAcceleration)) /
    Math.max(1, parameters.yawInertia)
  const recoveryDamping =
    parameters.recovery *
    (tuning.stability.yawNeutralInfluence +
      tuning.stability.yawSteeringInfluence *
        (1 - Math.abs(steeringInput))) *
    contactLoad * brakeStabilityAtPressure(parameters, pressure)
  const yawAcceleration =
    tireYawAcceleration - yawRate * recoveryDamping

  return { lateralAcceleration, yawAcceleration, tireResponse }
}
type LateralForces = ReturnType<typeof lateralForces>

function integrateDynamics(frame: DynamicsFrame, forces: LongitudinalForces, lateralForces: LateralForces, parameters: VehicleDynamicsParameters, tuning: VehicleDynamicsTuning): VehicleDynamicsResult {
  const { yawRate, dt, longitudinal, lateral, maxSpeed, steeringInput, contactLoad, angle } = frame
  const { longitudinalAcceleration, pressure } = forces
  const { yawAcceleration, lateralAcceleration, tireResponse } = lateralForces
  const maximumYawRate = Math.max(0, tuning.integration.maximumYawRate)
  const naturalYawRate = yawRate + yawAcceleration * dt
  const assistYaw = parameters.driftAssist?.yawRate ?? 0
  // Ease toward a bounded yaw target; never snap the heading or inject velocity.
  const assistedYawRate = assistYaw !== 0 &&
    naturalYawRate * Math.sign(assistYaw) < Math.abs(assistYaw)
    ? naturalYawRate + (assistYaw - naturalYawRate) * Math.min(1, dt * 18)
    : naturalYawRate
  const nextYawRate = clamp(
    assistedYawRate,
    -maximumYawRate,
    maximumYawRate,
  )
  let nextLongitudinal =
    longitudinal +
    (longitudinalAcceleration + nextYawRate * lateral) * dt
  let nextLateral =
    lateral +
    (lateralAcceleration - nextYawRate * longitudinal) * dt
  if (nextLongitudinal < 0) nextLongitudinal = 0
  nextLongitudinal = Math.min(
    nextLongitudinal,
    Math.max(1, parameters.absoluteSpeedLimit ??
      Math.max(1, parameters.safetySpeed ?? maxSpeed) *
        Math.max(1, tuning.integration.maximumSpeedFactor)),
  )

  // Below tire-operating speed, settle residual motion without affecting
  // normal cornering or erasing a high-speed slide.
  const steeringStability =
    1 -
    Math.abs(steeringInput) *
      (1 - clamp(tuning.stability.steeringRetention, 0, 1))
  const brakingStability = 1 - pressure * (1 - clamp(tuning.stability.brakingRetention, 0, 1))
  const lateralStability =
    Math.max(0, tuning.stability.lateralDamping) *
    Math.max(0, finiteOr(parameters.lateralStability ?? 1, 1)) *
    steeringStability *
    brakingStability *
    tireResponse *
    contactLoad
  nextLateral *= Math.exp(-lateralStability * dt)

  const lowSpeedSettling =
    (1 - tireResponse) *
    Math.max(0, tuning.stability.lowSpeedSettling) *
    contactLoad
  nextLateral *= Math.exp(-lowSpeedSettling * dt)
  const nextAngle = angle + nextYawRate * dt
  const nextHeadingX = Math.cos(nextAngle)
  const nextHeadingY = Math.sin(nextAngle)
  const vx =
    nextHeadingX * nextLongitudinal - nextHeadingY * nextLateral
  const vy =
    nextHeadingY * nextLongitudinal + nextHeadingX * nextLateral

  return {
    angle: nextAngle,
    vx,
    vy,
    yawRate: nextYawRate,
    speed: Math.hypot(vx, vy),
    lateralSpeed: nextLateral,
    longitudinalSpeed: nextLongitudinal,
  }
}

/**
 * Without tire contact, only aerodynamic drag can change planar momentum.
 * Integrate velocity in world space so a spinning chassis cannot redirect it
 * or hit a body-local engine/surface speed cap.
 */
function integrateAirborneDynamics(state: VehicleDynamicsState, frame: DynamicsFrame, parameters: VehicleDynamicsParameters, tuning: VehicleDynamicsTuning): VehicleDynamicsResult {
  const initialVx = finiteOr(state.vx)
  const initialVy = finiteOr(state.vy)
  const initialSpeed = Math.hypot(initialVx, initialVy)
  const speedRatio = clamp(initialSpeed / frame.maxSpeed, 0, Math.max(1, tuning.integration.maximumSpeedFactor))
  const nextSpeed = Math.max(0, initialSpeed - parameters.aerodynamicResistance * speedRatio * speedRatio * frame.dt)
  const retention = initialSpeed > 0 ? nextSpeed / initialSpeed : 0
  const vx = initialVx * retention
  const vy = initialVy * retention
  const maxYawRate = Math.max(0, tuning.integration.maximumYawRate)
  const yawRate = clamp(frame.yawRate, -maxYawRate, maxYawRate)
  const angle = frame.angle + yawRate * frame.dt
  return {
    angle, vx, vy, yawRate,
    speed: Math.hypot(vx, vy),
    lateralSpeed: -vx * Math.sin(angle) + vy * Math.cos(angle),
    longitudinalSpeed: vx * Math.cos(angle) + vy * Math.sin(angle),
  }
}

/**
 * Integrates a dynamic bicycle model in body-local coordinates.
 * Tire forces share a friction-circle budget with longitudinal braking.
 * Load transfer reduces rear cornering authority rather than deleting lateral velocity.
 */
export function stepVehicleDynamics(
  state: VehicleDynamicsState,
  control: VehicleDynamicsControl,
  parameters: VehicleDynamicsParameters,
  environment: VehicleDynamicsEnvironment,
  { deltaSeconds, tuning = VEHICLE_DYNAMICS_TUNING }: { deltaSeconds: number; tuning?: VehicleDynamicsTuning | undefined },
): VehicleDynamicsResult {
  const frame = createDynamicsFrame(state, control, parameters, environment, { deltaSeconds, tuning })
  if (frame.contactLoad === 0) return integrateAirborneDynamics(state, frame, parameters, tuning)
  const longitudinal = longitudinalForces(frame, control, parameters, environment, tuning)
  const axles = axleCapacities(frame, longitudinal, parameters, tuning)
  const lateral = lateralForces(frame, longitudinal, axles, parameters, tuning)
  return integrateDynamics(frame, longitudinal, lateral, parameters, tuning)
}
