import type { RaceVehicle } from '@/domain/race/raceState'
import { getVehicleStepContext } from '@/domain/race/trackContext'
import type { RoadPath } from '@/domain/track/pathBuilder'

/** A nearest-point projection may switch between nearby samples on a sharp
 * bend without the chassis travelling that arc length. Check the real
 * geometry and timing state; the monitor must not credit that arc distance.
 */
export function isLocalPlayerProjection(
  path: RoadPath, before: RaceVehicle, after: RaceVehicle, { dt, crossedGate, window }: { dt: number; crossedGate: boolean; window: number },
): boolean {
  if (!before.player || !after.player || crossedGate ||
      before.lap !== after.lap || before.nextSector !== after.nextSector ||
      before.finishedAt !== after.finishedAt ||
      before.recoveryAnchorIndex !== after.recoveryAnchorIndex ||
      before.recoveryReacquiredIndex !== after.recoveryReacquiredIndex) return false
  const count = path.points.length
  const oldPoint = path.points[before.pathIndex]
  const newPoint = path.points[after.pathIndex]
  if (!oldPoint || !newPoint) return false
  const raw = Math.abs(after.pathIndex - before.pathIndex)
  const separation = path.closed ? Math.min(raw, count - raw) : raw
  if (separation === 0 || separation > window) return false
  const displacement = Math.hypot(after.x - before.x, after.y - before.y)
  const motionBound = Math.max(2, Math.max(before.speed, after.speed) * dt * 1.5 + 2)
  if (!Number.isFinite(displacement) || displacement > motionBound) return false
  const distance = (position: { x: number; y: number }, point: { x: number; y: number }) =>
    Math.hypot(position.x - point.x, position.y - point.y)
  const priorGap = distance(before, oldPoint) - distance(before, newPoint)
  const currentGap = distance(after, oldPoint) - distance(after, newPoint)
  if (currentGap < -1e-6 || priorGap > 2 * displacement + 1e-6) return false
  // Replay the engine's bounded support query from the previous route sample.
  const projected = getVehicleStepContext(path, { ...after, pathIndex: before.pathIndex },
    undefined, window)
  return projected.nearest.index === after.pathIndex
}
