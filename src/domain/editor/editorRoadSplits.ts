import { ROAD_GEOMETRY } from '@/domain/config'
import { EDITOR_LIMITS } from '@/domain/editor/editorGeometry'
import { distance } from '@/domain/geometry/math'
import type { RoadSplit, TrackPoint, Vector2 } from '@/domain/model'
import { trackPointSectionId, type RoadPath, type RoadPathPoint } from '@/domain/track/pathBuilder'

export interface EditorSplitHit {
  readonly point: RoadPathPoint
  readonly index: number
  readonly distance: number
}

type SplitPick = { readonly hit: EditorSplitHit } | { readonly message: string }

const SPLIT_SNAP_HYSTERESIS = 8
const SPLIT_SNAP_AMBIGUITY = 5
const SPLIT_MINIMUM_ZOOM = 0.01
const BUCKET_ROAD_WIDTHS = 2
const BUCKET_SIZE = ROAD_GEOMETRY.surfaceWidth * BUCKET_ROAD_WIDTHS

/** Give each new outgoing section an ID before any anchor can refer to it. */
export function materializeEditorRoadSections(points: readonly TrackPoint[]): readonly TrackPoint[] {
  const used = new Set(points.flatMap(point => point.id === undefined ? [] : [point.id]))
  let updated: TrackPoint[] | undefined
  for (const [index, point] of points.entries()) {
    if (point.id !== undefined) continue
    const base = trackPointSectionId(point, index)
    let id = base
    for (let suffix = 1; used.has(id); suffix += 1) id = `${base}-${suffix}`
    used.add(id)
    updated ??= [...points]
    updated[index] = { ...point, id }
  }
  return updated ?? points
}

export function editorSplitSnapRadius(zoom: number): number {
  return EDITOR_LIMITS.segmentHitScreenPixels / Math.max(SPLIT_MINIMUM_ZOOM, zoom)
}

function sectionSuccessors(path: RoadPath, controls: readonly TrackPoint[]): ReadonlyMap<string, string | undefined> {
  const successors = new Map<string, string | undefined>()
  let prior = path.points[0]?.sectionId
  for (const { sectionId } of path.points) {
    if (prior === sectionId) continue
    if (prior !== undefined) successors.set(prior, sectionId)
    prior = sectionId
  }
  const final = path.closed ? path.points[0]?.sectionId : controls.at(-1)?.id
  if (prior !== undefined) successors.set(prior, final)
  return successors
}

export function splitSectionsChanged(
  before: RoadPath, oldControls: readonly TrackPoint[], after: RoadPath, newControls: readonly TrackPoint[], splits: readonly RoadSplit[],
): boolean {
  const previous = sectionSuccessors(before, oldControls)
  const next = sectionSuccessors(after, newControls)
  return splits.some(({ entry, exit }) => previous.get(entry.sectionId) !== next.get(entry.sectionId) ||
    previous.get(exit.sectionId) !== next.get(exit.sectionId))
}

function bucketKey(column: number, row: number): string {
  return `${column}:${row}`
}

/** Index the immutable main road when the tool first needs its samples. */
export function editorSplitPicker(path: RoadPath) {
  const buckets = new Map<string, number[]>()
  path.points.forEach((point, index) => {
    const key = bucketKey(Math.floor(point.x / BUCKET_SIZE), Math.floor(point.y / BUCKET_SIZE))
    const bucket = buckets.get(key)
    if (bucket) bucket.push(index)
    else buckets.set(key, [index])
  })
  return (world: Vector2, zoom: number, reject: (index: number) => string | undefined, prior?: number): SplitPick | undefined => {
    const radius = editorSplitSnapRadius(zoom)
    const hits = splitHits(path, buckets, world, radius)
    const selected = closestEligible(hits, reject)
    if (!selected || !('hit' in selected)) return selected
    const priorPoint = prior === undefined ? undefined : path.points[prior]
    if (priorPoint && !sameApproach(path, selected.hit.point, priorPoint, radius) &&
      distance(world, priorPoint) <= radius + SPLIT_SNAP_HYSTERESIS / zoom) {
      return { hit: { index: prior ?? selected.hit.index, point: priorPoint, distance: distance(world, priorPoint) } }
    }
    const ambiguous = hasAmbiguousApproach(path, hits, selected.hit, { radius, tolerance: SPLIT_SNAP_AMBIGUITY / zoom }, reject)
    return ambiguous ? { message: 'Aim for one stretch of road to snap.' } : selected
  }
}

function splitHits(path: RoadPath, buckets: ReadonlyMap<string, number[]>, world: Vector2, radius: number): EditorSplitHit[] {
  const hits: EditorSplitHit[] = []
  for (let column = Math.floor((world.x - radius) / BUCKET_SIZE); column <= Math.floor((world.x + radius) / BUCKET_SIZE); column += 1) {
    for (let row = Math.floor((world.y - radius) / BUCKET_SIZE); row <= Math.floor((world.y + radius) / BUCKET_SIZE); row += 1) {
      const indices = buckets.get(bucketKey(column, row))
      if (indices) collectSplitHits(hits, path, indices, world, radius)
    }
  }
  return hits.sort((left, right) => left.distance - right.distance || left.index - right.index)
}

function collectSplitHits(hits: EditorSplitHit[], path: RoadPath, indices: readonly number[], world: Vector2, radius: number): void {
  for (const index of indices) {
    const point = path.points[index]
    if (!point) continue
    const gap = distance(world, point)
    if (gap <= radius) hits.push({ point, index, distance: gap })
  }
}

function closestEligible(hits: readonly EditorSplitHit[], reject: (index: number) => string | undefined): SplitPick | undefined {
  let message: string | undefined
  for (const hit of hits) {
    const reason = reject(hit.index)
    if (!reason) return { hit }
    message ??= reason
  }
  return message ? { message } : undefined
}

function sameApproach(path: RoadPath, first: RoadPathPoint, second: RoadPathPoint, radius: number): boolean {
  const gap = Math.abs(first.distance - second.distance)
  return Math.min(gap, path.closed ? path.totalLength - gap : gap) <= ROAD_GEOMETRY.surfaceWidth + radius
}

function hasAmbiguousApproach(
  path: RoadPath, hits: readonly EditorSplitHit[], selected: EditorSplitHit, limits: { readonly radius: number; readonly tolerance: number },
  reject: (index: number) => string | undefined,
): boolean {
  for (const hit of hits) {
    if (hit.distance > selected.distance + limits.tolerance) return false
    if (!sameApproach(path, selected.point, hit.point, limits.radius) && !reject(hit.index)) return true
  }
  return false
}
