import type { Vector2 } from '@/domain/model'
import { MANUAL_RECOVERY_TICKS, manualRecoveryTicksRemaining, type RaceState, type RaceVehicle } from '@/domain/race/raceState'

/** Only the local human gets a restart signal. Green fades over 18 running ticks. */
export function manualRecoverySignal(state: RaceState): { color: number; progress: number; alpha: number } | null {
  const player = state.vehicles.find(vehicle => vehicle.player)
  const unlock = player?.manualRecoveryUntilTick
  if (state.phase !== 'running' || unlock === undefined) return null
  const remaining = manualRecoveryTicksRemaining(player, state.tick)
  if (remaining > 0) return { color: 0xfacc15, progress: 1 - remaining / MANUAL_RECOVERY_TICKS, alpha: 1 }
  const alpha = 1 - (state.tick - unlock) / 18
  return alpha > 0 ? { color: 0x4ade80, progress: 1, alpha } : null
}

function blend(from: number, to: number, fraction: number): number {
  return from + (to - from) * fraction
}

function blendAngle(from: number, to: number, fraction: number): number {
  const shortestTurn = Math.atan2(Math.sin(to - from), Math.cos(to - from))
  return from + shortestTurn * fraction
}

const SNAP_DISTANCE = 30

function exceedsSnapDistance(before: RaceVehicle, vehicle: RaceVehicle): boolean {
  const dx = vehicle.x - before.x
  const dy = vehicle.y - before.y
  // The inner diamond always lies within the minimum teleport radius.
  if (Math.abs(dx) + Math.abs(dy) < SNAP_DISTANCE) return false
  return Math.hypot(dx, dy) > Math.max(SNAP_DISTANCE, Math.max(Math.abs(before.speed), Math.abs(vehicle.speed)) / 24)
}

function mustSnap(
  before: RaceVehicle,
  vehicle: RaceVehicle,
  discontinuities: ReadonlySet<string>,
): boolean {
  return discontinuities.has(vehicle.id) ||
    before.finishedAt !== vehicle.finishedAt ||
    before.structureRunId !== vehicle.structureRunId ||
    // Guard non-event teleports and stale state without inventing physics.
    exceedsSnapDistance(before, vehicle)
}

function blendVehicle(before: RaceVehicle, vehicle: RaceVehicle, alpha: number): RaceVehicle {
  return {
    ...vehicle,
    x: blend(before.x, vehicle.x, alpha),
    y: blend(before.y, vehicle.y, alpha),
    z: blend(before.z, vehicle.z, alpha),
    angle: blendAngle(before.angle, vehicle.angle, alpha),
    speed: blend(before.speed, vehicle.speed, alpha),
    slip: blend(before.slip, vehicle.slip, alpha),
    // The car's vector silhouette depends on the suspension and landing
    // animation as well as its pose. Don't step its scale at 60 Hz.
    suspensionCompression: blend(before.suspensionCompression, vehicle.suspensionCompression, alpha),
    landingIntensity: blend(before.landingIntensity, vehicle.landingIntensity, alpha),
    verticalVelocity: blend(before.verticalVelocity, vehicle.verticalVelocity, alpha),
  }
}

function blendPreviewPoint(before: Vector2 | undefined, after: Vector2 | undefined, alpha: number, fallback: Vector2): Vector2 {
  return before && after ? { x: blend(before.x, after.x, alpha), y: blend(before.y, after.y, alpha) }
    : after ?? before ?? fallback
}

function blendPreview(
  previous: RaceState['cameraHints'], current: RaceState['cameraHints'],
  player: RaceVehicle | undefined, alpha: number,
): readonly Vector2[] | undefined {
  const oldPreview = previous.preview
  const preview = current.preview
  const playerPoint = player && { x: player.x, y: player.y }
  if (!oldPreview?.length || !preview?.length) {
    return preview && playerPoint ? [playerPoint, ...preview.slice(1)] : preview
  }
  // Duplicate the shorter window's endpoint so both ends of the transition
  // describe the same bounds and the camera remains continuous.
  const length = Math.max(oldPreview.length, preview.length)
  const points = new Array<Vector2>(length)
  for (let index = 0; index < length; index++) {
    if (index === 0 && playerPoint) {
      points[index] = playerPoint
      continue
    }
    const before = oldPreview[Math.min(index, oldPreview.length - 1)]
    const after = preview[Math.min(index, preview.length - 1)]
    points[index] = blendPreviewPoint(before, after, alpha, current.target)
  }
  return points
}

/**
 * Render-only pose interpolation. Physics, race timing, checkpoint checks and
 * network packets must continue to consume the authoritative fixed-step state.
 */
export function interpolateRaceState(
  previous: RaceState,
  current: RaceState,
  fraction: number,
  discontinuities: ReadonlySet<string>,
): RaceState {
  if (previous.phase !== 'running' || current.phase !== 'running') return current
  const alpha = Math.max(0, Math.min(1, fraction))
  if (alpha === 1) return current

  let player: RaceVehicle | undefined
  let playerRecovered = false
  const vehicles = current.vehicles.map((vehicle, index) => {
    // The fixed-step engine preserves roster order. Only search when a caller
    // supplies a different lineup; the common display frame needs no lookup map.
    const aligned = previous.vehicles[index]
    const before = aligned?.id === vehicle.id ? aligned : previous.vehicles.find(old => old.id === vehicle.id)
    const snap = !before || mustSnap(before, vehicle, discontinuities)
    const visual = snap ? vehicle : blendVehicle(before, vehicle, alpha)
    if (vehicle.player && !player) {
      player = visual
      playerRecovered = snap
    }
    return visual
  })
  const oldHints = previous.cameraHints
  const hints = current.cameraHints
  const blendedPreview = playerRecovered ? undefined : blendPreview(oldHints, hints, player, alpha)
  return {
    ...current,
    elapsed: blend(previous.elapsed, current.elapsed, alpha),
    vehicles,
    cameraHints: playerRecovered ? hints : {
      ...hints,
      target: {
        x: blend(oldHints.target.x, hints.target.x, alpha),
        y: blend(oldHints.target.y, hints.target.y, alpha),
      },
      roadAngle: blendAngle(oldHints.roadAngle, hints.roadAngle, alpha),
      speed: blend(oldHints.speed, hints.speed, alpha),
      upcomingCurve: blend(oldHints.upcomingCurve, hints.upcomingCurve, alpha),
      shake: blend(oldHints.shake, hints.shake, alpha),
      ...(blendedPreview ? {
        preview: blendedPreview,
      } : {}),
    },
  }
}
