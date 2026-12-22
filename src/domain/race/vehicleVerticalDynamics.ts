export interface VehicleVerticalState {
  readonly z: number
  readonly verticalVelocity: number
  readonly grounded: boolean
  readonly suspensionCompression: number
  readonly landingIntensity: number
}

export interface VehicleVerticalEnvironment {
  readonly previousSurfaceHeight: number
  readonly surfaceHeight: number
  readonly grade: number
  readonly longitudinalSpeed: number
  readonly previousOverRoad: boolean
  readonly overRoad: boolean
  /** Leaving a ramp's raised support can expose ordinary road under the car. */
  readonly leftJumpSupport?: boolean
  /** Present only when grounded motion crosses the authored takeoff lip
   * in its launch direction. A lateral bridge departure is not a takeoff. */
  readonly jumpTakeoff?: {
    readonly height: number
    readonly grade: number
  }
}

export interface VehicleVerticalResult extends VehicleVerticalState {
  readonly contactLoad: number
}

export const SUPPORT_HEIGHT_EPSILON = 0.01

function supportedJumpTakeoff(environment: VehicleVerticalEnvironment, dt: number, surfaceHeight: number): VehicleVerticalEnvironment['jumpTakeoff'] {
  const takeoff = environment.jumpTakeoff
  if (!takeoff || dt <= 0 || !environment.previousOverRoad) return undefined
  if (!Number.isFinite(takeoff.height) || !Number.isFinite(takeoff.grade) ||
      !(takeoff.height > surfaceHeight + SUPPORT_HEIGHT_EPSILON) ||
      !(takeoff.grade > 0) || !(environment.longitudinalSpeed > 0)) return undefined
  return takeoff
}

function verticalStepFrame(state: VehicleVerticalState, environment: VehicleVerticalEnvironment, deltaSeconds: number) {
  const dt = clamp(
    finiteOr(deltaSeconds),
    0,
    VERTICAL_DYNAMICS.maximumDeltaSeconds,
  )
  const previousSurfaceHeight = Math.max(
    0,
    finiteOr(environment.previousSurfaceHeight),
  )
  const surfaceHeight = Math.max(0, finiteOr(environment.surfaceHeight))
  const z = Math.max(
    0,
    finiteOr(state.z, state.grounded ? previousSurfaceHeight : surfaceHeight),
  )
  const verticalVelocity = finiteOr(state.verticalVelocity)
  const landingIntensity = clamp(
    finiteOr(state.landingIntensity) *
      Math.exp(-VERTICAL_DYNAMICS.landingDecay * dt),
    0,
    1,
  )

  return { dt, previousSurfaceHeight, surfaceHeight, z, verticalVelocity, landingIntensity }
}
type VerticalStepFrame = ReturnType<typeof verticalStepFrame>

function advanceAirborneVehicle(environment: VehicleVerticalEnvironment, frame: VerticalStepFrame): VehicleVerticalResult {
  const { dt, previousSurfaceHeight, surfaceHeight, z, verticalVelocity, landingIntensity } = frame
  const nextVerticalVelocity =
    verticalVelocity - VERTICAL_DYNAMICS.gravity * dt
  const nextZ =
    z +
    verticalVelocity * dt -
    0.5 * VERTICAL_DYNAMICS.gravity * dt * dt
  // A car may still be ascending when a rising ramp intercepts its flight.
  // Resolve that swept contact instead of letting it pass through the deck.
  const risingRoadContact =
    environment.previousOverRoad &&
    environment.overRoad &&
    surfaceHeight > previousSurfaceHeight + SUPPORT_HEIGHT_EPSILON &&
    z >= previousSurfaceHeight - SUPPORT_HEIGHT_EPSILON
  if ((nextVerticalVelocity <= 0 || risingRoadContact) && nextZ <= surfaceHeight) {
    const grade = clamp(
      finiteOr(environment.grade),
      -VERTICAL_DYNAMICS.maximumGrade,
      VERTICAL_DYNAMICS.maximumGrade,
    )
    const speed = Math.max(0, finiteOr(environment.longitudinalSpeed))
    const impact = clamp(
      (speed * Math.sin(grade) - nextVerticalVelocity) *
        VERTICAL_DYNAMICS.landingVelocityScale,
      0,
      1,
    )
    return {
      z: surfaceHeight,
      verticalVelocity: 0,
      grounded: true,
      suspensionCompression: impact,
      landingIntensity: impact,
      contactLoad: clamp(
        1 + impact * VERTICAL_DYNAMICS.landingContactScale,
        VERTICAL_DYNAMICS.minimumContactLoad,
        VERTICAL_DYNAMICS.maximumContactLoad,
      ),
    }
  }
  return {
    z: Math.max(surfaceHeight, nextZ),
    verticalVelocity: nextVerticalVelocity,
    grounded: false,
    suspensionCompression: 0,
    landingIntensity,
    contactLoad: 0,
  }
}

function advanceSupportedVehicle(state: VehicleVerticalState, environment: VehicleVerticalEnvironment, frame: VerticalStepFrame): VehicleVerticalResult {
  const { dt, previousSurfaceHeight, surfaceHeight, z, verticalVelocity, landingIntensity } = frame
  // Launch height belongs to the actual supported lip crossing, not the previous
  // frame's lateral terrain sample (which may have been higher on a cross-slope).
  const takeoff = supportedJumpTakeoff(environment, dt, surfaceHeight)
  if (takeoff) {
    const grade = clamp(takeoff.grade, 0, VERTICAL_DYNAMICS.maximumGrade)
    const speed = Math.max(0, finiteOr(environment.longitudinalSpeed))
    if (speed > 0) {
      return {
        z: takeoff.height,
        verticalVelocity: speed * Math.sin(grade),
        grounded: false,
        suspensionCompression: 0,
        landingIntensity,
        contactLoad: 0,
      }
    }
  }

  const lostRaisedRoadSupport =
    environment.previousOverRoad &&
    (!environment.overRoad || environment.leftJumpSupport === true) &&
    previousSurfaceHeight > surfaceHeight + SUPPORT_HEIGHT_EPSILON &&
    z > surfaceHeight + SUPPORT_HEIGHT_EPSILON
  if (lostRaisedRoadSupport) {
    return {
      z,
      verticalVelocity: Math.min(0, verticalVelocity),
      grounded: false,
      suspensionCompression: 0,
      landingIntensity,
      contactLoad: 0,
    }
  }

  const surfaceVelocity =
    dt > 0 ? (surfaceHeight - previousSurfaceHeight) / dt : 0
  const compressionTarget = clamp(
    (surfaceVelocity - verticalVelocity) *
      (VERTICAL_DYNAMICS.suspensionTravel /
        VERTICAL_DYNAMICS.suspensionGradeScale),
    -1,
    1,
  )
  const response =
    1 - Math.exp(-VERTICAL_DYNAMICS.suspensionResponse * dt)
  const suspensionCompression =
    clamp(
      finiteOr(state.suspensionCompression) +
        (compressionTarget - finiteOr(state.suspensionCompression)) *
          response,
      -1,
      1,
    )
  return {
    z: surfaceHeight,
    verticalVelocity: surfaceVelocity,
    grounded: true,
    suspensionCompression,
    landingIntensity,
    contactLoad: clamp(
      1 +
        suspensionCompression *
          VERTICAL_DYNAMICS.suspensionContactScale,
      VERTICAL_DYNAMICS.minimumContactLoad,
      VERTICAL_DYNAMICS.maximumContactLoad,
    ),
  }
}

export function stepVehicleVerticalDynamics(state: VehicleVerticalState, environment: VehicleVerticalEnvironment, deltaSeconds: number): VehicleVerticalResult {
  const frame = verticalStepFrame(state, environment, deltaSeconds)
  return state.grounded ? advanceSupportedVehicle(state, environment, frame) : advanceAirborneVehicle(environment, frame)
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value))
}

function finiteOr(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback
}
import { VERTICAL_DYNAMICS } from '@/domain/config'
