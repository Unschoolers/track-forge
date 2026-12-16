import { clamp } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/model'

export interface RoadSegment {
  readonly start: Vector2
  readonly end: Vector2
}

export interface DistanceSample {
  readonly distance: number
  readonly gradient: Vector2
}

export type SegmentBuckets<T extends RoadSegment> = ReadonlyMap<string, readonly T[]>

interface PreparedSegment {
  readonly start: Vector2
  readonly segmentX: number
  readonly segmentY: number
  readonly lengthSquared: number
}

interface NearestSegment {
  squared: number
  offsetX: number
  offsetY: number
}

interface BucketCoordinate {
  readonly column: number
  readonly row: number
}

function prepareSegment(segment: RoadSegment): PreparedSegment {
  const segmentX = segment.end.x - segment.start.x
  const segmentY = segment.end.y - segment.start.y
  return { start: segment.start, segmentX, segmentY, lengthSquared: segmentX * segmentX + segmentY * segmentY }
}

function appendBucketSegments(bucket: readonly RoadSegment[], seen: Set<RoadSegment>, segments: PreparedSegment[]): void {
  for (const segment of bucket) {
    if (seen.has(segment)) continue
    seen.add(segment)
    segments.push(prepareSegment(segment))
  }
}

/** Preserve the original column, row and insertion order, including first-wins
 * ties. Repeated references to the same segment cannot improve its distance. */
function compileNeighborhood(buckets: SegmentBuckets<RoadSegment>, coordinate: BucketCoordinate, radius: number): readonly PreparedSegment[] {
  const seen = new Set<RoadSegment>()
  const segments: PreparedSegment[] = []
  for (let column = coordinate.column - radius; column <= coordinate.column + radius; column++) {
    for (let row = coordinate.row - radius; row <= coordinate.row + radius; row++) {
      appendBucketSegments(buckets.get(`${column}:${row}`) ?? [], seen, segments)
    }
  }
  return segments
}

function considerSegment(position: Vector2, segment: PreparedSegment, nearest: NearestSegment): void {
  const { start, segmentX, segmentY, lengthSquared } = segment
  const ratio = lengthSquared <= 0.000_001
    ? 0
    : clamp(((position.x - start.x) * segmentX + (position.y - start.y) * segmentY) / lengthSquared, 0, 1)
  const offsetX = position.x - (start.x + segmentX * ratio)
  const offsetY = position.y - (start.y + segmentY * ratio)
  const distanceSquared = offsetX * offsetX + offsetY * offsetY
  if (distanceSquared >= nearest.squared) return
  nearest.squared = distanceSquared
  nearest.offsetX = offsetX
  nearest.offsetY = offsetY
}

function sampleSegments(position: Vector2, segments: readonly PreparedSegment[]): DistanceSample {
  const nearest = { squared: Number.POSITIVE_INFINITY, offsetX: 0, offsetY: 0 }
  for (const segment of segments) considerSegment(position, segment, nearest)
  const distance = Math.sqrt(nearest.squared)
  const gradient = Number.isFinite(distance) && distance > 0.000_001
    ? { x: nearest.offsetX / distance, y: nearest.offsetY / distance }
    : { x: 0, y: 0 }
  return { distance, gradient }
}

/** Only one prepared neighborhood per immutable bucket index. Cache geometry,
 * not sampled heights or positions, so every query is still exact. */
export function createBucketDistanceLookup(buckets: SegmentBuckets<RoadSegment>) {
  let column: number | undefined
  let row: number | undefined
  let cachedRadius: number | undefined
  let segments: readonly PreparedSegment[] = []
  return (position: Vector2, coordinate: BucketCoordinate, radius: number): DistanceSample => {
    if (coordinate.column !== column || coordinate.row !== row || radius !== cachedRadius) {
      segments = compileNeighborhood(buckets, coordinate, radius)
      column = coordinate.column
      row = coordinate.row
      cachedRadius = radius
    }
    return sampleSegments(position, segments)
  }
}
