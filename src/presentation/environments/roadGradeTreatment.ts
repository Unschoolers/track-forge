import type { Vector2 } from '@/domain/model'
import { elevationLight, geometrySlopeLight, slopeLightOverlay } from '@/phaser/rendering/lighting'

/** A road ribbon's longitudinal grade defines a world-space surface normal.
 * Reversing both the path tangent and grade preserves the same lighting. */
export function roadGradeLight(grade: number, from: Vector2, to: Vector2, night: boolean, height = 0): ReturnType<typeof slopeLightOverlay> {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const length = Math.hypot(dx, dy)
  if (!Number.isFinite(grade) || !Number.isFinite(length) || length === 0) return slopeLightOverlay(0, night)
  const rise = Math.tan(grade)
  const shade = geometrySlopeLight({ x: rise * dx / length, y: rise * dy / length })
  // Dark pavement needs less fill than the surrounding ground. Preserve
  // directional contrast on the steepest faces and cap the highlight.
  return slopeLightOverlay(shade + elevationLight(height) * 0.74 * (1 - Math.abs(shade)), night)
}
