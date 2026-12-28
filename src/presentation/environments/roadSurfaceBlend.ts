import { clamp } from '@/domain/geometry/math'
import type { SurfaceId } from '@/domain/model'
import type { RoadPath, RoadPathPoint } from '@/domain/track/pathBuilder'

export interface RoadSurfaceBlend {
  readonly before: SurfaceId
  readonly after: SurfaceId
  /** Signed world distance from the material join to the segment start. */
  readonly offset: number
  readonly radius: number
}

type SurfaceJoin = Pick<RoadSurfaceBlend, 'before' | 'after'> & { readonly distance: number }
type SurfaceTransition = SurfaceJoin & Pick<RoadSurfaceBlend, 'radius'>

const BLEND_RADIUS = 26
const MIDPOINT_FRACTION = 0.5
const SMOOTHSTEP = { quadratic: 3, cubic: 2 } as const
const blendCache = new WeakMap<RoadPath, ReadonlyMap<number, RoadSurfaceBlend>>()

function segmentEnd(path: RoadPath, index: number): number {
  return path.points[index + 1]?.distance ?? path.totalLength
}

function surfaceJoins(path: RoadPath, segmentCount: number): SurfaceJoin[] {
  const joins: SurfaceJoin[] = []
  let first: RoadPathPoint | undefined
  let previous: RoadPathPoint | undefined
  for (let index = 0; index < segmentCount; index += 1) {
    const point = path.points[index]
    if (!point || point.distance >= segmentEnd(path, index)) continue
    if (previous && previous.surface !== point.surface) {
      joins.push({ before: previous.surface, after: point.surface, distance: point.distance })
    }
    first ??= point
    previous = point
  }
  if (path.closed && first && previous && previous.surface !== first.surface) {
    joins.unshift({ before: previous.surface, after: first.surface, distance: first.distance })
  }
  return joins
}

function radiusLimit(join: SurfaceJoin, neighbor: number | undefined, endpoint: number): number {
  return neighbor === undefined
    ? Math.abs(join.distance - endpoint)
    : Math.abs(join.distance - neighbor) * MIDPOINT_FRACTION
}

function surfaceTransitions(path: RoadPath, segmentCount: number): readonly SurfaceTransition[] {
  const joins = surfaceJoins(path, segmentCount)
  const first = joins[0]
  const last = joins.at(-1)
  if (!first || !last) return []
  const start = path.points[0]?.distance ?? 0
  const previous = path.closed ? last.distance - path.totalLength : undefined
  const next = path.closed ? first.distance + path.totalLength : undefined
  const transitions = joins.map((join, index) => ({
    ...join,
    radius: Math.min(
      BLEND_RADIUS,
      radiusLimit(join, joins[index - 1]?.distance ?? previous, start),
      radiusLimit(join, joins[index + 1]?.distance ?? next, path.totalLength),
    ),
  }))
  const firstTransition = transitions[0]
  const lastTransition = transitions.at(-1)
  if (previous === undefined || next === undefined || !firstTransition || !lastTransition) return transitions
  return [{ ...lastTransition, distance: previous }, ...transitions, { ...firstTransition, distance: next }]
}

function nearestTransition(
  start: number,
  end: number,
  previous: SurfaceTransition | undefined,
  next: SurfaceTransition | undefined,
): SurfaceTransition | undefined {
  const before = previous && start - previous.distance < previous.radius ? previous : undefined
  const after = next && next.distance - end < next.radius ? next : undefined
  if (!before || !after) return before ?? after
  // Two disjoint blend intervals can still meet the same long quad. Give
  // that quad to the closer join, with the previous join winning a tie.
  const middle = start + (end - start) * MIDPOINT_FRACTION
  return middle - before.distance <= after.distance - middle ? before : after
}

function planRoadSurfaceBlends(path: RoadPath): ReadonlyMap<number, RoadSurfaceBlend> {
  const segmentCount = path.closed ? path.points.length : path.points.length - 1
  const transitions = surfaceTransitions(path, segmentCount)
  const blends = new Map<number, RoadSurfaceBlend>()
  if (!transitions.length) return blends
  let nextIndex = 0
  let next = transitions[nextIndex]
  let previous: SurfaceTransition | undefined
  for (let index = 0; index < segmentCount; index += 1) {
    const point = path.points[index]
    const end = segmentEnd(path, index)
    if (!point || point.distance >= end) continue
    const start = point.distance
    while (next && next.distance <= start) {
      previous = next
      nextIndex += 1
      next = transitions[nextIndex]
    }
    const transition = nearestTransition(start, end, previous, next)
    if (!transition) continue
    const { before, after, distance, radius } = transition
    blends.set(index, { before, after, offset: start - distance, radius })
  }
  return blends
}

/** Blend assignments indexed by the start sample of each drivable segment. */
export function roadSurfaceBlends(path: RoadPath): ReadonlyMap<number, RoadSurfaceBlend> {
  const cached = blendCache.get(path)
  if (cached) return cached
  const blends = planRoadSurfaceBlends(path)
  blendCache.set(path, blends)
  return blends
}

/** Smoothstep weight of the surface after the join at a point along the segment. */
export function roadSurfaceBlendWeight(blend: RoadSurfaceBlend, distanceFromStart: number): number {
  const ratio = clamp(MIDPOINT_FRACTION + (blend.offset + distanceFromStart) / blend.radius * MIDPOINT_FRACTION, 0, 1)
  return smoothMaterialWeight(ratio)
}

/** Cubic interpolation with zero slope at both ends of a normalized interval. */
export function smoothMaterialWeight(ratio: number): number {
  return ratio * ratio * (SMOOTHSTEP.quadratic - SMOOTHSTEP.cubic * ratio)
}
