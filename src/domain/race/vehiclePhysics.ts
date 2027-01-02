import {
  CAR_SPECS,
  OFFROAD_SURFACE,
  SURFACE_SPECS,
  VEHICLE_TERRAIN_SPECS,
} from '@/domain/config'
import { clamp } from '@/domain/geometry/math'
import type { SurfaceId } from '@/domain/model'
import type { VehicleStepContext } from '@/domain/race/trackContext'
import type { DriverInput, RaceVehicle } from '@/domain/race/raceState'
import { stepVehicleDynamics } from '@/domain/race/vehicleDynamics'
import type { DriftCalibration } from './driftCalibration'
import { DRIFT_BRAKE_TAP } from './driftTuning'
import { driftDynamics, driftBrakePressure, driftParameters, rearTraction, type DriftVehicle } from './driftTraction'
import type { DriftBoostRules } from '@/domain/race/driftBoost'
import {
  ARCADE_BRAKE_TIMING,
  BRAKE_CORNER_RESPONSE,
  type CarPhysicsSpec,
  type PlayerPhysicsOverride,
  type TerrainPhysicsModifier,
  brakingTractionForSurface,
  VEHICLE_DYNAMICS_TUNING,
} from '@/domain/race/vehiclePhysicsConfig'

// An exponential response reaches about 95% of the new grip in 0.15 s.
const SURFACE_GRIP_TIME_CONSTANT = 0.05
const FLAT_ROAD_GRADE_LIMIT = 0.025

/** Initial arcade practice tuning; ordinary race handling stays unchanged. */
export const BRAKE_TAP_DRIFT_TUNING = {
  maximumTapSeconds: 0.22,
  minimumForwardSpeed: 110,
  minimumSteering: 0.35,
  assistSeconds: 0.8,
  rearGripScale: 0.2,
  lateralStabilityScale: 0.03,
  yawRate: 2.1,
  targetSlipRadians: 25 * Math.PI / 180,
} as const

export type { PlayerPhysicsOverride } from './vehiclePhysicsConfig'

export interface SpeedAssist {
  readonly multiplier: number
  readonly accelerationMultiplier?: number
  readonly ceiling: number
}

type BoostInput = { readonly rules: DriftBoostRules; readonly activated: boolean; readonly active: boolean; readonly speedCeilingMultiplier: number }
type DynamicsParameters = Parameters<typeof stepVehicleDynamics>[2]

interface VehicleMotionSetup {
  readonly dt: number
  readonly humanDriver: boolean
  readonly driverPressure: number
  readonly brakePressure: number
  readonly aiSpeedBrake: boolean
  readonly braking: boolean
  readonly physicsSpeedLimit: number
  readonly stockMaxSpeed: number
  readonly maxSpeed: number
  readonly car: CarPhysicsSpec
  readonly surface: ReturnType<typeof getSurfaceSpec>
  readonly terrain: TerrainPhysicsModifier
  readonly terrainSpecs: Readonly<Record<SurfaceId | 'grass', TerrainPhysicsModifier>>
  readonly physicsVehicle: RaceVehicle
}

interface DriftTapState {
  readonly heldSeconds: number
  readonly assistSeconds: number
  readonly steeringDirection: number
  readonly assisting: boolean
  readonly slip: number
}

const NO_DRIFT: DriftTapState = { heldSeconds: 0, assistSeconds: 0, steeringDirection: 0, assisting: false, slip: 0 }

function getSurfaceSpec(surface: SurfaceId | 'grass') {
  return surface === 'grass' ? OFFROAD_SURFACE : SURFACE_SPECS[surface]
}

interface VehicleStepOptions {
  readonly speedLimit?: number | undefined
  readonly speedAssist?: SpeedAssist | undefined
  readonly boost?: BoostInput | undefined
  readonly playerPhysics?: PlayerPhysicsOverride | undefined
}
interface ResolvedVehicleStepOptions extends VehicleStepOptions {
  readonly speedLimit: number
}
interface PreparedVehicleMotion {
  readonly motion: VehicleMotionSetup
  readonly drift: DriftTapState
  readonly surfaceGrip: number
  readonly speedAssist: SpeedAssist | undefined
  readonly boost: BoostInput | undefined
}

export function stepVehicle(
  vehicle: RaceVehicle,
  input: DriverInput,
  context: VehicleStepContext,
  deltaSeconds: number,
  { speedLimit = Number.POSITIVE_INFINITY, speedAssist, boost, playerPhysics }: VehicleStepOptions = {},
): RaceVehicle {
  if (playerPhysics && !vehicle.player) throw new Error('Player physics cannot be applied to an AI vehicle')
  if (vehicle.finishedAt !== null) return stopFinishedVehicle(vehicle)
  const motion = resolveVehicleMotion(vehicle, input, context, deltaSeconds, { speedLimit, speedAssist, boost, playerPhysics })
  const drift = boost && vehicle.player ? resolveDriftTap(vehicle, input, context, motion, boost) : NO_DRIFT
  const surfaceGrip = resolveSurfaceGrip(vehicle, context, motion)
  const prepared: PreparedVehicleMotion = { motion, drift, surfaceGrip, speedAssist, boost }
  const dynamics = stepVehicleDynamics(
    { angle: motion.physicsVehicle.angle, vx: motion.physicsVehicle.vx, vy: motion.physicsVehicle.vy, yawRate: motion.physicsVehicle.yawRate },
    { steering: input.steering, throttle: motion.braking ? 0 : input.throttle * (1 - motion.driverPressure), braking: motion.braking,
      brakePressure: motion.brakePressure },
    buildDynamicsParameters(vehicle, input, context, prepared),
    { grade: context.grade, roadTangent: context.tangent, contactLoad: vehicle.contactLoad },
    { deltaSeconds: motion.dt, tuning: VEHICLE_DYNAMICS_TUNING },
  )
  return applyVehicleDynamics(vehicle, input, context, prepared, dynamics)
}

function stopFinishedVehicle(vehicle: RaceVehicle): RaceVehicle {
  return { ...vehicle, vx: 0, vy: 0, speed: 0, yawRate: 0, braking: false }
}

function resolveVehicleMotion(
  vehicle: RaceVehicle, input: DriverInput, context: VehicleStepContext, deltaSeconds: number,
  { speedLimit, speedAssist, boost, playerPhysics }: ResolvedVehicleStepOptions,
): VehicleMotionSetup {
  const dt = clamp(deltaSeconds, 0, VEHICLE_DYNAMICS_TUNING.integration.maximumDeltaSeconds)
  const humanDriver = vehicle.player
  const driverPressure = resolveDriverPressure(vehicle, input, dt, humanDriver)
  const aiSpeedBrake = !vehicle.player && vehicle.speed > speedLimit
  const brakePressure = Math.max(driverPressure, Number(aiSpeedBrake))
  const car = playerPhysics?.car ?? CAR_SPECS[vehicle.car]
  const surface = getSurfaceSpec(context.surface)
  const terrainSpecs = playerPhysics?.terrain ?? VEHICLE_TERRAIN_SPECS[vehicle.car]
  const terrain = terrainSpecs[context.surface]
  const physicsSpeedLimit = vehicle.player ? Number.POSITIVE_INFINITY : speedLimit
  const stockMaxSpeed = car.max * surface.max * terrain.max
  const maxSpeed = resolveEngineSpeed(stockMaxSpeed, physicsSpeedLimit, speedAssist, boost)
  const physicsVehicle = applyBoostActivation(vehicle, input, stockMaxSpeed, boost)
  return { dt, humanDriver, driverPressure, brakePressure, aiSpeedBrake, braking: input.braking || aiSpeedBrake,
    physicsSpeedLimit, stockMaxSpeed, maxSpeed, car, surface, terrain, terrainSpecs, physicsVehicle }
}

function resolveDriverPressure(vehicle: RaceVehicle, input: DriverInput, dt: number, humanDriver: boolean): number {
  if (!humanDriver) return clamp(input.brakePressure ?? Number(input.braking), 0, 1)
  return clamp((vehicle.brakePressure ?? 0) + (input.braking
    ? dt / ARCADE_BRAKE_TIMING.pressSeconds : -dt / ARCADE_BRAKE_TIMING.releaseSeconds), 0, 1)
}

function resolveEngineSpeed(
  stockMaxSpeed: number, physicsSpeedLimit: number, speedAssist: SpeedAssist | undefined, boost: BoostInput | undefined,
): number {
  const boostCeiling = boost ? stockMaxSpeed * boost.speedCeilingMultiplier : stockMaxSpeed
  const assistedSpeed = speedAssist
    ? Math.max(stockMaxSpeed, Math.min(stockMaxSpeed * speedAssist.multiplier, speedAssist.ceiling))
    : boost?.active ? boostCeiling : stockMaxSpeed
  const engineSpeed = boost ? Math.min(boostCeiling, assistedSpeed) : assistedSpeed
  return Math.min(physicsSpeedLimit, engineSpeed)
}

function applyBoostActivation(vehicle: RaceVehicle, input: DriverInput, stockMaxSpeed: number, boost: BoostInput | undefined): RaceVehicle {
  if (!boost?.activated || input.braking) return vehicle
  const headingX = Math.cos(vehicle.angle)
  const headingY = Math.sin(vehicle.angle)
  const longitudinal = vehicle.vx * headingX + vehicle.vy * headingY
  const lateral = -vehicle.vx * headingY + vehicle.vy * headingX
  const ceiling = stockMaxSpeed * boost.rules.speedCeilingMultiplier
  const boostedLongitudinal = Math.min(ceiling, Math.max(0, longitudinal) * boost.rules.initialSpeedMultiplier)
  return { ...vehicle, vx: boostedLongitudinal * headingX - lateral * headingY, vy: boostedLongitudinal * headingY + lateral * headingX }
}

function isIdleBoost(boost: BoostInput | undefined): boolean {
  return Boolean(boost && !boost.active && boost.speedCeilingMultiplier === 1 && !boost.activated)
}

function resolveDriftTap(
  vehicle: RaceVehicle, input: DriverInput, context: VehicleStepContext, motion: VehicleMotionSetup,
  boost: BoostInput | undefined,
): DriftTapState {
  const tuning = BRAKE_TAP_DRIFT_TUNING
  const available = motion.humanDriver && isIdleBoost(boost) && vehicle.grounded && context.onRoad && context.surface !== 'grass'
  const heading = available ? { x: Math.cos(vehicle.angle), y: Math.sin(vehicle.angle) } : { x: 0, y: 0 }
  const { x: headingX, y: headingY } = heading
  const forward = vehicle.vx * headingX + vehicle.vy * headingY
  const sideways = -vehicle.vx * headingY + vehicle.vy * headingX
  const slip = available ? Math.atan2(sideways, forward) : 0
  const canDrift = available && forward >= tuning.minimumForwardSpeed
  const previousTap = vehicle.driftTap
  const steeringDirection = Math.sign(input.steering)
  const turning = Math.abs(input.steering) >= tuning.minimumSteering
  const previousHeld = previousTap?.heldSeconds ?? 0
  const driftTurn = canDrift && turning
  const sameDirection = previousTap?.direction === steeringDirection
  const validPress = driftTurn && (previousHeld === 0 || sameDirection)
  const heldSeconds = nextTapHeldSeconds(input, validPress, previousHeld, motion.dt, tuning.maximumTapSeconds)
  const tapReleased = driftTurn && !input.braking && sameDirection &&
    previousHeld > 0 && previousHeld <= tuning.maximumTapSeconds + 1e-9
  const assistSeconds = nextTapAssistSeconds(input, previousTap, steeringDirection, motion.dt, { canDrift, turning, tapReleased })
  return { heldSeconds, assistSeconds, steeringDirection, assisting: assistSeconds > 0, slip }
}

function nextTapHeldSeconds(input: DriverInput, validPress: boolean, previousHeld: number, dt: number, maximumTap: number): number {
  if (!input.braking) return 0
  return validPress ? Math.min(maximumTap + 1, previousHeld + dt) : maximumTap + 1
}

function nextTapAssistSeconds(
  input: DriverInput, previousTap: RaceVehicle['driftTap'], direction: number, dt: number,
  { canDrift, turning, tapReleased }: { canDrift: boolean; turning: boolean; tapReleased: boolean },
): number {
  if (!canDrift || input.braking || !turning) return 0
  if (tapReleased) return BRAKE_TAP_DRIFT_TUNING.assistSeconds
  return previousTap?.direction === direction ? Math.max(0, previousTap.assistSeconds - dt - 1e-9) : 0
}

function resolveSurfaceGrip(vehicle: RaceVehicle, context: VehicleStepContext, motion: VehicleMotionSetup): number {
  const terrain = motion.terrain
  const extraGrip = 1 + ((terrain.highSpeedGrip ?? 1) - 1) * clamp((vehicle.speed - 170) / 40, 0, 1)
  const targetGrip = motion.surface.grip * terrain.grip * extraGrip
  const previousGrip = vehicle.speed === 0 ? targetGrip : vehicle.surfaceGrip ??
    getSurfaceSpec(vehicle.currentSurface).grip * motion.terrainSpecs[vehicle.currentSurface].grip
  if (previousGrip === targetGrip) return targetGrip
  return context.surface !== vehicle.currentSurface && targetGrip > previousGrip ? targetGrip :
    targetGrip + (previousGrip - targetGrip) * Math.exp(-motion.dt / SURFACE_GRIP_TIME_CONSTANT)
}

function dynamicsSpeedParameters(
  vehicle: RaceVehicle, context: VehicleStepContext,
  { motion, speedAssist, boost }: PreparedVehicleMotion,
): Pick<DynamicsParameters, 'maxSpeed' | 'steeringReferenceSpeed' | 'absoluteSpeedLimit' | 'accelerationMultiplier' | 'safetySpeed'> {
  const { car } = motion
  const activeBoost = boost?.active
  const assistedAcceleration = speedAssist?.accelerationMultiplier
  return {
    maxSpeed: motion.maxSpeed,
    steeringReferenceSpeed: speedAssist ? motion.stockMaxSpeed : undefined,
    absoluteSpeedLimit: absoluteSpeedLimit(vehicle, context, motion, boost),
    accelerationMultiplier: activeBoost ? boost.rules.accelerationMultiplier * (assistedAcceleration ?? 1) : assistedAcceleration,
    safetySpeed: Math.min(motion.physicsSpeedLimit, context.surface === 'street' ? car.max : car.looseSafetySpeed ?? car.max),
  }
}

function absoluteSpeedLimit(
  vehicle: RaceVehicle, context: VehicleStepContext, motion: VehicleMotionSetup, boost: BoostInput | undefined,
): number | undefined {
  // Stock engine power resumes immediately. Only the speed ceiling tapers.
  if (boost) {
    if (boost.active) return motion.maxSpeed
    return Math.min(motion.physicsSpeedLimit, motion.stockMaxSpeed * boost.speedCeilingMultiplier)
  }
  // On flat road, an AI must respect its current engine allowance when catch-up expires.
  return !vehicle.player && vehicle.grounded && context.onRoad && Math.abs(context.grade) < FLAT_ROAD_GRADE_LIMIT ? motion.maxSpeed : undefined
}

function buildDynamicsParameters(
  vehicle: RaceVehicle, input: DriverInput, context: VehicleStepContext,
  prepared: PreparedVehicleMotion,
): DynamicsParameters {
  const { motion, drift, surfaceGrip } = prepared
  const tuning = VEHICLE_DYNAMICS_TUNING
  const { car, terrain, surface } = motion
  const driftTuning = BRAKE_TAP_DRIFT_TUNING
  const assist = drift.assisting
  const speed = dynamicsSpeedParameters(vehicle, context, prepared)
  const airborne = vehicle.contactLoad === 0
  // Stable property layout avoids allocating and spreading temporary option objects on every tick.
  return {
    mass: car.mass, wheelbase: car.wheelbase, centerOfMassHeight: car.centerOfMassHeight,
    yawInertia: car.yawInertia, frontWeightBias: car.frontWeightBias, cornerStiffness: car.cornerStiffness,
    brakeForce: car.brakeForce, brakingTractionScale: brakingTractionForSurface(car, context.surface),
    brakeStabilityScale: car.brakeStabilityScale,
    lowSpeedBrakeCornerReserve: terrain.lowSpeedBrakeCornerReserve ?? 0,
    brakeCornerResponse: context.surface === 'grass' ? undefined : BRAKE_CORNER_RESPONSE[vehicle.car][context.surface],
    recovery: car.recovery,
    lateralStability: (1 + (car.lateralStability - 1) * Math.min(1, surfaceGrip * surfaceGrip)) *
      (assist ? driftTuning.lateralStabilityScale : 1),
    driftAssist: assist ? { rearGripScale: driftTuning.rearGripScale,
      yawRate: -drift.slip * drift.steeringDirection < driftTuning.targetSlipRadians
        ? drift.steeringDirection * driftTuning.yawRate : 0 } : undefined,
    // The air does not inherit road surface, boost or AI engine targets.
    maxSpeed: airborne ? car.max : speed.maxSpeed,
    steeringReferenceSpeed: speed.steeringReferenceSpeed,
    absoluteSpeedLimit: speed.absoluteSpeedLimit,
    accelerationMultiplier: speed.accelerationMultiplier,
    safetySpeed: speed.safetySpeed,
    engineAcceleration: car.accel * surface.accel * terrain.accel,
    maxSteerAngle: car.steer * tuning.steering.maximumAngleScale,
    lowSpeedSteerAngle: car.lowSpeedSteerAngle,
    grip: car.grip * surfaceGrip, brakeGrip: car.brake * surface.brake * terrain.brake,
    rollingResistance: (context.onRoad ? tuning.resistance.roadRolling : tuning.resistance.offroadRolling) * terrain.drag,
    aerodynamicResistance: airborne ? tuning.resistance.aerodynamicBase :
      (tuning.resistance.aerodynamicBase + Math.abs(input.steering) * car.steerLoss *
        tuning.resistance.steeringDragScale) * terrain.drag,
  }
}

function applyVehicleDynamics(
  vehicle: RaceVehicle, input: DriverInput, context: VehicleStepContext,
  { motion, drift, surfaceGrip, boost }: PreparedVehicleMotion, dynamics: ReturnType<typeof stepVehicleDynamics>,
): RaceVehicle {
  // Separate first contact from steady motion so successive copies retain their field layout.
  const next = vehicle.surfaceGrip === undefined ? { ...vehicle, surfaceGrip } : { ...vehicle }
  next.x += dynamics.vx * motion.dt
  next.y += dynamics.vy * motion.dt
  next.angle = dynamics.angle
  next.vx = dynamics.vx
  next.vy = dynamics.vy
  next.yawRate = dynamics.yawRate
  next.speed = dynamics.speed
  next.slip = Math.abs(dynamics.lateralSpeed)
  next.braking = motion.braking || motion.brakePressure > 0
  if (motion.humanDriver) next.brakePressure = motion.driverPressure
  if (boost && motion.humanDriver) {
    next.driftTap = { heldSeconds: drift.heldSeconds, assistSeconds: drift.assistSeconds,
      direction: drift.assisting || (input.braking && canDriftPress(vehicle, input, context, motion, boost)) ? drift.steeringDirection : 0 }
  } else if (vehicle.driftTap) next.driftTap = undefined
  next.currentSurface = context.surface
  next.surfaceGrip = surfaceGrip
  next.onCurb = context.onCurb
  return next
}

function canDriftPress(vehicle: RaceVehicle, input: DriverInput, context: VehicleStepContext, motion: VehicleMotionSetup, boost: BoostInput): boolean {
  const available = motion.humanDriver && !boost.active && boost.speedCeilingMultiplier === 1 && !boost.activated &&
    vehicle.grounded && context.onRoad && context.surface !== 'grass'
  const forward = available
    ? vehicle.vx * Math.cos(vehicle.angle) + vehicle.vy * Math.sin(vehicle.angle) : 0
  const turning = Math.abs(input.steering) >= BRAKE_TAP_DRIFT_TUNING.minimumSteering
  const previous = vehicle.driftTap
  const priorHeld = previous?.heldSeconds ?? 0
  return available && forward >= BRAKE_TAP_DRIFT_TUNING.minimumForwardSpeed && turning &&
    (priorHeld === 0 || previous?.direction === Math.sign(input.steering))
}

// Kept as the small surface-only adapter used by isolated callers. The race
// engine uses the richer track context above.
export function stepPlayer(
  vehicle: RaceVehicle,
  input: DriverInput,
  surface: SurfaceId,
  deltaSeconds: number,
): RaceVehicle {
  const tangent = { x: Math.cos(vehicle.angle), y: Math.sin(vehicle.angle) }
  return stepVehicle(
    vehicle,
    input,
    {
      nearest: {
        index: vehicle.pathIndex,
        point: {
          x: vehicle.x,
          y: vehicle.y,
          surface,
          distance: 0,
          segment: vehicle.pathIndex,
          sectionId: `fallback-${vehicle.pathIndex}`,
          structure: 'surface',
        },
        distance: 0,
      },
      onRoad: true,
      onCurb: false,
      surface,
      tangent,
      normal: { x: -tangent.y, y: tangent.x },
      surfaceHeight: vehicle.z,
      grade: 0,
      structureRunId: vehicle.structureRunId,
      terrainMaterial: 'grass',
      safeAboveWater: false,
    },
    deltaSeconds,
  )
}

/** Isolated flat-lot test drive. No boost phases, yaw target or assist clock. */
export function stepDriftVehicle(
  vehicle: DriftVehicle, input: DriverInput, context: VehicleStepContext, deltaSeconds: number,
  calibration: DriftCalibration,
): DriftVehicle {
  if (!vehicle.player || vehicle.finishedAt !== null) return vehicle
  const base = resolveVehicleMotion(vehicle, input, context, deltaSeconds, { speedLimit: Infinity })
  const { contact, traction, release, forward } = driftTireContact(vehicle, input, context, base)
  const motion = release ? { ...base, driverPressure: 0, brakePressure: 0 } : base
  const tapping = input.braking && contact.heldSeconds <= DRIFT_BRAKE_TAP.maximumTapSeconds
  const brakePressure = tapping ? driftBrakePressure(motion.brakePressure, calibration.initialPressureScale) : motion.brakePressure
  const prepared = { motion, drift: NO_DRIFT, surfaceGrip: resolveSurfaceGrip(vehicle, context, motion),
    speedAssist: undefined, boost: undefined }
  const stock = buildDynamicsParameters(vehicle, input, context, prepared)
  const dynamics = stepVehicleDynamics(
    vehicle,
    { steering: input.steering, throttle: motion.braking ? 0 : input.throttle * (1 - motion.driverPressure),
      braking: motion.braking, brakePressure },
    driftParameters(stock, vehicle, forward, traction, calibration),
    { grade: context.grade, roadTangent: context.tangent, contactLoad: vehicle.contactLoad },
    { deltaSeconds: motion.dt, tuning: driftDynamics() },
  )
  return { ...applyVehicleDynamics(vehicle, input, context, prepared, dynamics), driftContact: contact }
}

function driftTireContact(
  vehicle: DriftVehicle, input: DriverInput, context: VehicleStepContext, motion: VehicleMotionSetup,
) {
  const { minimumForwardSpeed, minimumSteering, maximumTapSeconds } = DRIFT_BRAKE_TAP
  const x = Math.cos(vehicle.angle)
  const y = Math.sin(vehicle.angle)
  const forward = vehicle.vx * x + vehicle.vy * y
  const sideways = vehicle.vy * x - vehicle.vx * y
  const previous = vehicle.driftContact
  const held = previous?.heldSeconds ?? 0
  const direction = Math.sign(input.steering)
  const turning = Math.abs(input.steering) >= minimumSteering && (held === 0 || previous?.direction === direction)
  const valid = vehicle.grounded && context.onRoad && turning && forward >= minimumForwardSpeed
  const heldSeconds = nextTapHeldSeconds(input, valid, held, motion.dt, maximumTapSeconds)
  const release = valid && releasedBrakeTap(input, held, maximumTapSeconds)
  const traction = rearTraction(vehicle, motion.car, input, { forward, sideways, distance: vehicle.speed * motion.dt }, release)
  const contact = { heldSeconds, direction, sliding: Boolean(traction), rearSlip: traction?.rearSlip ?? 0 }
  return { contact, traction, release, forward }
}

const TAP_ROUNDING = 1e-9

function releasedBrakeTap(input: DriverInput, held: number, maximumTap: number): boolean {
  return !input.braking && held > 0 && held <= maximumTap + TAP_ROUNDING
}
