import { ROAD_GEOMETRY } from '@/domain/config'
import { clamp } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/model'
import { RACE_COUNTDOWN_SECONDS, type RaceCameraHints } from '@/domain/race/raceState'

export interface RaceCameraState {
  readonly x: number
  readonly y: number
  readonly angle: number
  readonly zoom: number
  readonly shake: Vector2
  /** Render-only angular velocity while using the comfort camera. */
  readonly comfortAngularVelocity?: number
}

export interface RaceCameraOptions {
  readonly dynamicZoom: boolean
  readonly comfortMode?: boolean
  readonly steering: number
  readonly viewport?: { readonly width: number; readonly height: number }
}

/**
 * Race framing lives here so camera distance can be tuned without touching the
 * follow/rotation algorithm. Higher zoom values move the camera closer.
 */
export const RACE_CAMERA_TUNING = {
  playerScreenY: 2 / 3,
  countdownZoomMultiplier: 2,
  initialZoom: 1.2,
  normalStraightZoom: 1.2,
  fastestStraightZoom: 1.16,
  cornerZoom: 1.28,
  fixedZoom: 1.18,
  minimumZoom: 1.02,
  maximumZoom: 1.3,
  zoomInResponse: 1.65,
  maximumRotationRadiansPerSecond: 2.3,
  zoomOutResponse: 4.2,
} as const

const NORMAL_ROTATION = {
  steering: { quiet: 0.025, full: 0.08 },
  heading: { quiet: 0.02, full: 0.14 },
  curve: { quiet: 0.055, full: 0.2 },
  baseResponse: 5.2,
  steeringBonus: 1.2,
} as const

const CAMERA_REFERENCE_SHORT_SIDE = 640

export const COMFORT_CAMERA_TUNING = {
  maxRotationRadiansPerSecond: Math.PI / 4,
  angularAcceleration: Math.PI,
  headingResponse: 2.2,
  positionResponse: 5.5,
  lookAheadFraction: 0.5,
  referenceShortSide: CAMERA_REFERENCE_SHORT_SIDE,
} as const

/** Match the large-screen composition to a 640px short side. Keep phone
 * framing intact and use logical viewport dimensions, not device pixel density. */
function raceViewportScale(viewport?: RaceCameraOptions['viewport']): number {
  return viewport ? Math.max(1, Math.min(viewport.width, viewport.height) / CAMERA_REFERENCE_SHORT_SIDE) : 1
}

function normalCameraViewport(viewport?: RaceCameraOptions['viewport']): RaceCameraOptions['viewport'] {
  const scale = raceViewportScale(viewport)
  return viewport && scale > 1 ? { width: viewport.width / scale, height: viewport.height / scale } : viewport
}

/** Constant for a given logical viewport, independent of race speed or curves. */
export function comfortCameraZoom(viewport?: RaceCameraOptions['viewport']): number {
  return RACE_CAMERA_TUNING.fixedZoom * raceViewportScale(viewport)
}

export function createRaceCamera(
  initial: Pick<RaceCameraState, 'x' | 'y' | 'angle'>,
  options?: Pick<RaceCameraOptions, 'comfortMode' | 'viewport'>,
): RaceCameraState {
  return {
    ...initial,
    zoom: options?.comfortMode ? comfortCameraZoom(options.viewport) : RACE_CAMERA_TUNING.initialZoom,
    shake: { x: 0, y: 0 },
  }
}

interface RaceCameraViewOptions extends Pick<RaceCameraOptions, 'dynamicZoom' | 'comfortMode'> {
  readonly width: number
  readonly height: number
  readonly countdown: number
  readonly reducedMotion?: boolean
}

const HALF = .5

/** Vehicles point along local +X. Follow the car with its nose facing the top of the screen. */
export function raceCameraRotation(heading: number): number {
  return -heading - Math.PI * HALF
}

export function smoothstep(fraction: number): number {
  return fraction * fraction * (3 - 2 * fraction)
}

function presentationZoom(zoom: number, options: RaceCameraViewOptions): number {
  if (!options.dynamicZoom) return RACE_CAMERA_TUNING.fixedZoom
  if (options.reducedMotion || options.countdown <= 0) return zoom
  // Smoothstep keeps the lens still at both ends, including a longer Nearby wait.
  const remaining = clamp(options.countdown / RACE_COUNTDOWN_SECONDS, 0, 1)
  const eased = smoothstep(remaining)
  return zoom * (1 + (RACE_CAMERA_TUNING.countdownZoomMultiplier - 1) * eased)
}

/** Compose the rendered view without feeding the countdown back into gameplay zoom. */
export function raceCameraView(
  camera: RaceCameraState,
  player: Vector2,
  options: RaceCameraViewOptions,
): Pick<RaceCameraState, 'x' | 'y' | 'zoom'> {
  if (options.comfortMode) return camera
  const zoom = presentationZoom(camera.zoom, options) * raceViewportScale(options)
  const forwardX = Math.cos(camera.angle)
  const forwardY = Math.sin(camera.angle)
  // Replace only the forward part of the smoothed preview. Keep its lateral
  // movement through bends and use the displayed zoom to hold a steady anchor.
  const along = (camera.x - player.x) * forwardX + (camera.y - player.y) * forwardY
  const offset = (RACE_CAMERA_TUNING.playerScreenY - HALF) * options.height / zoom - along
  return { x: camera.x + forwardX * offset, y: camera.y + forwardY * offset, zoom }
}

function wrapAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle))
}

function smoothActivation(value: number, { quiet, full }: { readonly quiet: number; readonly full: number }): number {
  return smoothstep(clamp((value - quiet) / (full - quiet), 0, 1))
}

function normalRotationResponse(headingError: number, steering: number, upcomingCurve: number): number {
  // Ease from a small quiet band instead of abruptly engaging the rotation.
  // The normal response is still reached at the original activation thresholds.
  const steeringAmount = smoothActivation(Math.abs(steering), NORMAL_ROTATION.steering)
  const headingAmount = smoothActivation(Math.abs(headingError), NORMAL_ROTATION.heading)
  const curveAmount = smoothActivation(upcomingCurve, NORMAL_ROTATION.curve)
  return (NORMAL_ROTATION.baseResponse + NORMAL_ROTATION.steeringBonus * steeringAmount) * Math.max(steeringAmount, headingAmount, curveAmount)
}

function framePreview(
  preview: readonly Vector2[],
  viewport: NonNullable<RaceCameraOptions['viewport']>,
  angle: number,
  preferredZoom: number,
): { readonly target: Vector2; readonly zoom: number } | undefined {
  const player = preview[0]
  if (!player || viewport.width <= 0 || viewport.height <= 0) return undefined
  const forwardX = Math.cos(angle)
  const forwardY = Math.sin(angle)
  let near = 0
  let far = 0
  let left = 0
  let right = 0
  for (const point of preview) {
    const dx = point.x - player.x
    const dy = point.y - player.y
    const along = dx * forwardX + dy * forwardY
    const across = dy * forwardX - dx * forwardY
    near = Math.min(near, along)
    far = Math.max(far, along)
    left = Math.min(left, across)
    right = Math.max(right, across)
  }
  // Reserve screen space for the HUD and pedals, including short landscape layouts.
  const halfWidth = Math.max(1, viewport.width / 2 - 16)
  const halfHeight = viewport.height / 2 - Math.min(104, viewport.height * 0.23)
  const zoom = Math.max(RACE_CAMERA_TUNING.minimumZoom, Math.min(
    preferredZoom,
    2 * halfWidth / (right - left + ROAD_GEOMETRY.edgeWidth),
    2 * halfHeight / (far - near + ROAD_GEOMETRY.edgeWidth),
  ))
  const alongRoom = Math.max(0, halfHeight - 24) / zoom
  const acrossRoom = Math.max(0, halfWidth - 24) / zoom
  const along = clamp((near + far) / 2, -alongRoom, alongRoom)
  const across = clamp((left + right) / 2, -acrossRoom, acrossRoom)
  return {
    target: {
      x: player.x + along * forwardX - across * forwardY,
      y: player.y + along * forwardY + across * forwardX,
    },
    zoom,
  }
}

function followPosition(
  camera: RaceCameraState,
  target: Vector2,
  player: Vector2 | undefined,
  { viewport, angle, zoom, positionFollow }: { viewport: RaceCameraOptions['viewport']; angle: number; zoom: number; positionFollow: number },
): Vector2 {
  let x = camera.x + (target.x - camera.x) * positionFollow
  let y = camera.y + (target.y - camera.y) * positionFollow
  if (player && viewport && viewport.width > 0 && viewport.height > 0) {
    // The preview may include another arm of a bend, or the car may have just
    // recovered far away. Preserve the look-ahead where possible, but keep
    // the player clear of the screen edges in camera-relative coordinates.
    const forwardX = Math.cos(angle)
    const forwardY = Math.sin(angle)
    const dx = player.x - x
    const dy = player.y - y
    const along = dx * forwardX + dy * forwardY
    const across = dy * forwardX - dx * forwardY
    const alongLimit = viewport.height * 0.28 / zoom
    const acrossLimit = viewport.width * 0.25 / zoom
    const alongExcess = along - clamp(along, -alongLimit, alongLimit)
    const acrossExcess = across - clamp(across, -acrossLimit, acrossLimit)
    x += alongExcess * forwardX - acrossExcess * forwardY
    y += alongExcess * forwardY + acrossExcess * forwardX
  }
  return { x, y }
}

function followZoom(zoom: number, target: number, dynamicZoom: boolean, dt: number): number {
  const response = target > zoom ? RACE_CAMERA_TUNING.zoomInResponse : RACE_CAMERA_TUNING.zoomOutResponse
  const follow = dynamicZoom ? 1 - Math.exp(-dt * response) : 1
  return clamp(zoom + (target - zoom) * follow, RACE_CAMERA_TUNING.minimumZoom, RACE_CAMERA_TUNING.maximumZoom)
}

function advanceComfortCamera(
  camera: RaceCameraState,
  hints: RaceCameraHints,
  options: RaceCameraOptions,
  dt: number,
): RaceCameraState {
  const tuning = COMFORT_CAMERA_TUNING
  const error = wrapAngle(hints.roadAngle - camera.angle)
  const desiredVelocity = clamp(error * tuning.headingResponse,
    -tuning.maxRotationRadiansPerSecond, tuning.maxRotationRadiansPerSecond)
  const previousVelocity = camera.comfortAngularVelocity ?? 0
  const accelerationStep = tuning.angularAcceleration * dt
  const velocity = previousVelocity + clamp(desiredVelocity - previousVelocity, -accelerationStep, accelerationStep)
  const angle = camera.angle + velocity * dt
  const zoom = comfortCameraZoom(options.viewport)
  const player = hints.preview?.[0]
  const target = player ? {
    x: player.x + (hints.target.x - player.x) * tuning.lookAheadFraction,
    y: player.y + (hints.target.y - player.y) * tuning.lookAheadFraction,
  } : hints.target
  const position = followPosition(camera, target, player, { viewport: options.viewport, angle, zoom,
    positionFollow: 1 - Math.exp(-dt * tuning.positionResponse) })
  return { ...position, angle, zoom, shake: { x: 0, y: 0 }, comfortAngularVelocity: velocity }
}

export function advanceRaceCamera(
  camera: RaceCameraState,
  hints: RaceCameraHints,
  options: RaceCameraOptions,
  deltaSeconds: number,
): RaceCameraState {
  const dt = clamp(deltaSeconds, 0, 1)
  if (options.comfortMode) return advanceComfortCamera(camera, hints, options, dt)
  const positionFollow = 1 - Math.exp(-dt * 9.2)
  const headingError = wrapAngle(hints.roadAngle - camera.angle)
  const rotationResponse = normalRotationResponse(headingError, options.steering, hints.upcomingCurve)
  const rotationFollow = 1 - Math.exp(-dt * rotationResponse)
  // Never spin the world instantly when path sampling changes branches.
  const angle = camera.angle + clamp(
    headingError * rotationFollow,
    -RACE_CAMERA_TUNING.maximumRotationRadiansPerSecond * dt,
    RACE_CAMERA_TUNING.maximumRotationRadiansPerSecond * dt,
  )
  const curveAmount = clamp((hints.upcomingCurve - 0.055) / 0.34, 0, 1)
  const speedAmount = clamp((hints.speed - 80) / 220, 0, 1)
  // Move closer for drift readability when the upcoming road still fits.
  const straightZoom =
    RACE_CAMERA_TUNING.normalStraightZoom +
    (RACE_CAMERA_TUNING.fastestStraightZoom -
      RACE_CAMERA_TUNING.normalStraightZoom) *
      speedAmount
  const dynamicTarget =
    straightZoom +
    (RACE_CAMERA_TUNING.cornerZoom - straightZoom) * curveAmount
  const viewport = normalCameraViewport(options.viewport)
  const framing = options.dynamicZoom && hints.preview && viewport
    ? framePreview(hints.preview, viewport, angle, dynamicTarget)
    : undefined
  const target = framing?.target ?? hints.target
  const targetZoom = options.dynamicZoom
    ? (framing?.zoom ?? dynamicTarget)
    : RACE_CAMERA_TUNING.fixedZoom
  const zoom = followZoom(camera.zoom, targetZoom, options.dynamicZoom, dt)
  const { x, y } = followPosition(camera, target, hints.preview?.[0], { viewport, angle, zoom, positionFollow })
  return {
    x,
    y,
    angle,
    zoom,
    shake: {
      x: hints.shake,
      y: hints.shake * 0.5,
    },
  }
}
