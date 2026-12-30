import { clamp, distance } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/model'
import { targetRadius, type ObjectivePoint } from '@/domain/playground/model'
import { smoothstep } from './raceCamera'

export const LANDING_MS = 5_000
export const IMPACT_MS = 420
const PUSH_MS = 1_850
const PULL_AT_MS = 2_600
const PULL_MS = 1_950
const HALF = .5
const SWEEP = .095
const COMPOSITION = { across: .395, down: .31, drop: .056, landscapeDrop: .10, rim: 1.1, detail: .54, span: .65 }

interface LandingView extends Vector2 {
  readonly rotation: number
  readonly zoom: number
}

// The frame contains the whole ring and the exact touchdown, even on a long miss.
export function landingFocus(target: ObjectivePoint, point: Vector2) {
  const radius = targetRadius(target)
  const separation = distance(target, point)
  const extra = Math.max(0, separation - radius) * HALF
  const shift = separation > 0 ? extra / separation : 0
  return {
    x: target.x + (point.x - target.x) * shift,
    y: target.y + (point.y - target.y) * shift,
    radius: (radius + extra) * COMPOSITION.rim,
    detail: {
      x: (point.x + target.x) * HALF,
      y: (point.y + target.y) * HALF,
      radius: Math.max(radius * COMPOSITION.detail, separation * COMPOSITION.span),
    },
  }
}

/** Fixed world anchors, eased from the final driving view. Screen sizes are in render pixels. */
export function landingCamera(start: LandingView, focus: ReturnType<typeof landingFocus>,
  viewport: { width: number; height: number }, elapsed: number, reduced: boolean): LandingView {
  const rise = reduced ? 1 : smoothstep(clamp((elapsed - IMPACT_MS) / PUSH_MS, 0, 1))
  const drift = reduced ? 1 : smoothstep(clamp((elapsed - IMPACT_MS) / (LANDING_MS - IMPACT_MS), 0, 1))
  // Close in on the measured segment first, then settle on the complete dial.
  const pull = reduced ? 1 : smoothstep(clamp((elapsed - PULL_AT_MS) / PULL_MS, 0, 1))
  const { detail } = focus
  const x = detail.x + (focus.x - detail.x) * pull
  const y = detail.y + (focus.y - detail.y) * pull
  const rotation = start.rotation + (reduced ? 0 : SWEEP * drift)
  const radius = Math.min(viewport.width * COMPOSITION.across, viewport.height * COMPOSITION.down)
  const endZoom = radius / (detail.radius + (focus.radius - detail.radius) * pull)
  const zoom = start.zoom * (endZoom / start.zoom) ** rise
  const drop = viewport.height * (viewport.width > viewport.height ? COMPOSITION.landscapeDrop : COMPOSITION.drop) / zoom
  return {
    x: start.x + (x - start.x - Math.sin(rotation) * drop) * rise,
    y: start.y + (y - start.y - Math.cos(rotation) * drop) * rise,
    zoom, rotation,
  }
}
