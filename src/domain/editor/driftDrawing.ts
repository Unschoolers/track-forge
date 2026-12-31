import { EDITOR_LIMITS, finalizeDrawGesture, planPointInsertion } from '@/domain/editor/editorGeometry'
import type { TrackPoint, Vector2 } from '@/domain/model'
import {
  distance, insideLot, MAX_DRIFT_SECONDS, MIN_DRIFT_SECONDS, MIN_SPACING,
  normalizeDriftLayout, street, type Layout,
} from '@/domain/race/driftLayouts'

const DRAG_SCREEN_PIXELS = 4
const FIRST_SUBDIVISION_COUNT = 2
const PENULTIMATE_CONTROL = -2
// A subdivision of a line just over the maximum gap must still clear the minimum.
const MAX_STROKE_ZOOM = EDITOR_LIMITS.maximumControlGapScreenPixels / (FIRST_SUBDIVISION_COUNT * MIN_SPACING)

interface DrawingSnapshot {
  readonly layout: Layout
  readonly issue: string | undefined
}

function layoutIssue(layout: Layout): string | undefined {
  try {
    normalizeDriftLayout(layout)
    return undefined
  } catch (error: unknown) {
    switch (error instanceof Error ? error.message : undefined) {
      case 'Invalid drift point count':
        return layout.routeKind === 'circuit' ? 'Add at least 3 points.' : 'Add at least 2 points.'
      case 'Invalid drift point placement':
        return 'Keep points inside the lot and farther apart.'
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

function snapshot(layout: Layout): DrawingSnapshot {
  for (const point of layout.points) Object.freeze(point)
  Object.freeze(layout.points)
  return { layout: Object.freeze(layout), issue: layoutIssue(layout) }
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

function strokeControls(layout: Layout, samples: readonly Vector2[], zoom: number): readonly TrackPoint[] {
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

export class DriftDrawing {
  private current: DrawingSnapshot
  private readonly history: DrawingSnapshot[] = []
  private readonly future: DrawingSnapshot[] = []

  constructor(initial: Layout) {
    this.current = snapshot({ ...initial, points: initial.points.map(point => ({ ...point })) })
  }

  get layout(): Layout {
    return this.current.layout
  }

  get issue(): string | undefined {
    return this.current.issue
  }

  get canUndo(): boolean {
    return this.history.length > 0
  }

  get canRedo(): boolean {
    return this.future.length > 0
  }

  draw(samples: readonly Vector2[], zoom: number): void {
    if (!Number.isFinite(zoom) || zoom <= 0 || !samples.every(insideLot)) return
    const points = strokeControls(this.layout, samples, zoom)
    if (points.length) this.edit([...this.layout.points, ...points])
  }

  move(index: number, position: Vector2): void {
    const point = this.layout.points[index]
    if (!point || !Number.isFinite(position.x) || !Number.isFinite(position.y) || distance(point, position) === 0) return
    this.edit(this.layout.points.map((control, i) => i === index ? { ...control, x: position.x, y: position.y } : control))
  }

  insert(segmentIndex: number, position: Vector2): void {
    const { points, routeKind } = this.layout
    const first = points[0]
    const segments = routeKind === 'circuit' && first && points.length > 1 ? [...points, first] : points
    const insertion = planPointInsertion(segments, segmentIndex, position)
    if (!insertion) return
    const { index, point } = insertion
    this.edit([...points.slice(0, index), ...street([point]), ...points.slice(index)])
  }

  remove(index: number): void {
    if (!this.layout.points[index]) return
    this.edit(this.layout.points.filter((_, i) => i !== index))
  }

  clear(): void {
    if (this.layout.points.length) this.edit([])
  }

  reverse(): void {
    const { points, routeKind } = this.layout
    const fixed = Number(routeKind === 'circuit')
    if (points.length - fixed > 1) this.edit([...points.slice(0, fixed), ...points.slice(fixed).reverse()])
  }

  undo(): void {
    const previous = this.history.pop()
    if (!previous) return
    this.future.push(this.current)
    this.current = previous
  }

  redo(): void {
    const next = this.future.pop()
    if (!next) return
    this.history.push(this.current)
    this.current = next
  }

  private edit(points: readonly TrackPoint[]): void {
    const next = snapshot({ ...this.layout, points })
    if (this.history.length === EDITOR_LIMITS.historyLimit) this.history.shift()
    this.history.push(this.current)
    this.current = next
    this.future.length = 0
  }
}
