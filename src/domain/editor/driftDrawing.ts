import { EDITOR_LIMITS, finalizeDrawGesture } from '@/domain/editor/editorGeometry'
import type { TrackPoint, Vector2 } from '@/domain/model'
import { distance, MAX_DRIFT_SECONDS, MIN_DRIFT_SECONDS, MIN_SPACING, normalizeDriftLayout, street, type Layout } from '@/domain/race/driftLayouts'

const DRAG_SCREEN_PIXELS = 4
const FIRST_SUBDIVISION_COUNT = 2
const PENULTIMATE_CONTROL = -2
// A subdivision of a line just over the maximum gap must still clear the minimum.
const MAX_STROKE_ZOOM = EDITOR_LIMITS.maximumControlGapScreenPixels / (FIRST_SUBDIVISION_COUNT * MIN_SPACING)

export function layoutIssue(layout: Layout): string | undefined {
  try {
    normalizeDriftLayout(layout)
    return undefined
  } catch (error: unknown) {
    switch (error instanceof Error ? error.message : undefined) {
      case 'Invalid drift point count':
        return layout.routeKind === 'circuit' ? 'Add at least 3 points.' : 'Add at least 2 points.'
      case 'Invalid drift point placement':
        return 'Keep points farther apart.'
      case 'Drift course is too long':
        return 'Shorten the course.'
      case 'Drift sections overlap':
        return 'Leave more space between sections.'
      case 'Invalid drift lap count':
        return 'Set a valid lap count.'
      case 'Invalid drift time limit':
        return `Set the time limit to ${MIN_DRIFT_SECONDS}–${MAX_DRIFT_SECONDS} seconds.`
      default:
        return 'Check the route layout.'
    }
  }
}

function spacedAfter(point: Vector2, previous: Vector2 | undefined): boolean {
  return previous === undefined || distance(point, previous) > MIN_SPACING
}

function keepRelease(added: TrackPoint[], release: TrackPoint, anchor: TrackPoint | undefined): void {
  if (spacedAfter(release, added.at(-1) ?? anchor)) {
    added.push(release)
    return
  }
  const previous = added.at(PENULTIMATE_CONTROL) ?? anchor
  if (previous && spacedAfter(release, previous)) added[added.length - 1] = release
}

function spaceStroke(
  controls: readonly TrackPoint[], anchor: TrackPoint | undefined, start: TrackPoint | undefined, snapped: boolean,
): TrackPoint[] {
  const added: TrackPoint[] = []
  for (const point of controls.slice(Number(Boolean(anchor)), -1)) {
    if (spacedAfter(point, added.at(-1) ?? anchor)) added.push(point)
  }

  const release = snapped ? undefined : controls.at(-1)
  if (release && spacedAfter(release, start)) keepRelease(added, release, anchor)

  let last = added.at(-1)
  while (last && last !== start && !spacedAfter(last, start)) {
    added.pop()
    last = added.at(-1)
  }
  return added
}

export function strokeControls(
  layout: Pick<Layout, 'points' | 'routeKind'>,
  samples: readonly Vector2[],
  zoom: number,
): readonly TrackPoint[] {
  const first = samples[0]
  const release = samples.at(-1)
  if (!first || !release) return []
  const anchor = layout.points.at(-1)
  const start = layout.routeKind === 'circuit' ? layout.points[0] : undefined
  if (!samples.some(point => distance(first, point) * zoom >= DRAG_SCREEN_PIXELS)) {
    return spacedAfter(first, anchor) && spacedAfter(first, start) ? street([first]) : []
  }

  const controls = street(anchor ? [anchor, ...samples] : samples)
  const seam = layout.routeKind === 'circuit' ? start ?? controls[0] : undefined
  const snapped = seam !== undefined && distance(release, seam) < EDITOR_LIMITS.closeDistance
  if (snapped) controls[controls.length - 1] = seam
  const finalized = finalizeDrawGesture(controls, 1, Math.min(zoom, MAX_STROKE_ZOOM))
  return street(spaceStroke(finalized, anchor, seam, snapped))
}
