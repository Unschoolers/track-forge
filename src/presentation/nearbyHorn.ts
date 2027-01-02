import type { FeedbackEvent } from '@/application/ports/feedback'
import type { Vector2 } from '@/domain/model'

const HEARING_RADIUS = 850
const MIN_VOLUME = .18

/** Rotate the world offset with the displayed camera. Screen up is negative Y. */
export function nearbyHorn(
  listener: Vector2 | undefined, source: Vector2 | undefined, rotation: number | undefined,
): Extract<FeedbackEvent, { type: 'horn' }> {
  if (!listener || !source) return { type: 'horn', volume: MIN_VOLUME }
  const x = source.x - listener.x
  const y = source.y - listener.y
  const range = Math.hypot(x, y)
  if (!Number.isFinite(range)) return { type: 'horn', volume: MIN_VOLUME }
  const volume = Math.max(MIN_VOLUME, 1 - range / HEARING_RADIUS)
  if (!range || rotation === undefined || !Number.isFinite(rotation)) return { type: 'horn', volume }
  const cos = Math.cos(rotation), sin = Math.sin(rotation)
  return {
    type: 'horn', volume,
    direction: { right: (x * cos - y * sin) / range, forward: -(x * sin + y * cos) / range },
  }
}
