import { ROAD_GEOMETRY } from '@/domain/config'
import { clamp } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/model'
import { nearestPathPoint } from '@/domain/track/pathBuilder'
import type { CompiledSplit, RoadPath, RoadPathPoint } from '@/domain/track/roadPathTypes'
import { roadGateGeometry } from '@/domain/track/trackGeometry'

export const SPLIT_APPROACH_SAMPLES = 40
export const SPLIT_CONTACT_WINDOW = 4
export const SPLIT_JUNCTION_WINDOW = 10
const MOUTH_SEPARATION = ROAD_GEOMETRY.onRoadRadius * 1.45

export type SplitArm = 'original' | 'alternate'

export interface SplitMouth {
  readonly originalIndex: number
  readonly alternateIndex: number
  readonly center: Vector2
  readonly tangent: Vector2
}

interface SplitGuidance {
  readonly path: RoadPath
  readonly first: number
  readonly last: number
}

export interface SplitRoute {
  readonly split: CompiledSplit
  readonly original: RoadPath
  readonly alternate: RoadPath
  readonly forward: SplitMouth
  readonly reverse: SplitMouth
  readonly guidance: SplitGuidance
}

function originalArm(trunk: RoadPath, split: CompiledSplit): RoadPath {
  const { entryIndex, exitIndex } = split
  const start = trunk.points[entryIndex]?.distance ?? 0
  const totalLength = (trunk.points[exitIndex]?.distance ?? start) - start
  const points = trunk.points.slice(entryIndex, exitIndex + 1)
    .map(point => ({ ...point, distance: point.distance - start }))
  const indexAt = (index: number) => entryIndex + clamp(index, 0, points.length - 1)
  return {
    points, totalLength, closed: false, crossings: [], terrainSurface: trunk.terrainSurface,
    roadSurface: {
      jumpLips: [],
      at: (index, position) => trunk.roadSurface.at(indexAt(index), position),
      atSegmentEnd: (index, position, direction) => trunk.roadSurface.atSegmentEnd(indexAt(index), position, direction),
      gradeAt: index => trunk.roadSurface.gradeAt(indexAt(index)),
    },
  }
}

function findMouth(original: RoadPath, alternate: RoadPath, reversed: boolean): SplitMouth | undefined {
  let matching = reversed ? original.points.length - 1 : 0
  let separation = -1
  let mouth: SplitMouth | undefined
  for (let offset = 1; offset < alternate.points.length - 1; offset++) {
    const index = reversed ? alternate.points.length - 1 - offset : offset
    const point = alternate.points[index]
    if (!point) break
    const nearest = nearestPathPoint(original, point, matching, SPLIT_JUNCTION_WINDOW)
    if (!nearest) break
    matching = nearest.index
    if (nearest.distance <= separation) continue
    const geometry = roadGateGeometry(original, matching)
    if (!geometry) continue
    separation = nearest.distance
    mouth = { originalIndex: matching, alternateIndex: index, center: geometry.center, tangent: geometry.tangent }
    if (separation >= MOUTH_SEPARATION) break
  }
  return mouth
}

export function trunkSample(path: RoadPath, index: number): number {
  const count = path.points.length
  return path.closed ? ((index % count) + count) % count : clamp(index, 0, count - 1)
}

interface GuidanceSample {
  readonly path: RoadPath
  readonly index: number
  readonly point: RoadPathPoint
}

function appendGuidanceSample(samples: GuidanceSample[], path: RoadPath, index: number): void {
  const point = path.points[index]
  if (point) samples.push({ path, index, point })
}

function guidanceSamples(trunk: RoadPath, { path, entryIndex, exitIndex }: CompiledSplit): GuidanceSample[] {
  const points: GuidanceSample[] = []
  const available = trunk.points.length - (exitIndex - entryIndex + 1)
  const padding = Math.min(SPLIT_APPROACH_SAMPLES, Math.floor(available / 2))
  for (let index = entryIndex - padding; index < entryIndex; index++) {
    if (index >= 0 || trunk.closed) appendGuidanceSample(points, trunk, trunkSample(trunk, index))
  }
  for (const index of path.points.keys()) appendGuidanceSample(points, path, index)
  for (let index = exitIndex + 1; index <= exitIndex + padding; index++) {
    if (index < trunk.points.length || trunk.closed) appendGuidanceSample(points, trunk, trunkSample(trunk, index))
  }
  return points
}

function alternateGuidance(trunk: RoadPath, split: CompiledSplit): SplitGuidance {
  const samples = guidanceSamples(trunk, split)
  let totalLength = 0
  const points = samples.map(({ point }, index) => {
    const previous = samples[index - 1]?.point
    if (previous) totalLength += Math.hypot(point.x - previous.x, point.y - previous.y)
    return { ...point, distance: totalLength }
  })
  const first = samples.findIndex(sample => sample.path === split.path)
  const sampleAt = (index: number) => samples[clamp(index, 0, samples.length - 1)]
  return {
    first, last: first + split.path.points.length - 1,
    path: {
      points, totalLength, closed: false, crossings: [], terrainSurface: trunk.terrainSurface,
      roadSurface: {
        jumpLips: [],
        at: (index, position) => {
          const sample = sampleAt(index)
          return sample ? sample.path.roadSurface.at(sample.index, position) : trunk.roadSurface.at(0, position)
        },
        atSegmentEnd: (index, position, direction) => {
          const sample = sampleAt(index)
          return sample ? sample.path.roadSurface.atSegmentEnd(sample.index, position, direction) : trunk.roadSurface.atSegmentEnd(0, position, direction)
        },
        gradeAt: (index) => {
          const sample = sampleAt(index)
          return sample ? sample.path.roadSurface.gradeAt(sample.index) : 0
        },
      },
    },
  }
}

const layouts = new WeakMap<RoadPath, ReadonlyMap<string, SplitRoute>>()
const noSplits: ReadonlyMap<string, SplitRoute> = new Map()

function compileRoute(trunk: RoadPath, split: CompiledSplit): SplitRoute | undefined {
  const original = originalArm(trunk, split)
  const alternate = split.path
  const forward = findMouth(original, alternate, false)
  const reverse = findMouth(original, alternate, true)
  if (!forward || !reverse) return undefined
  return { split, original, alternate, forward, reverse, guidance: alternateGuidance(trunk, split) }
}

export function splitRoutes(path: RoadPath): ReadonlyMap<string, SplitRoute> {
  if (!path.splits?.length) return noSplits
  const cached = layouts.get(path)
  if (cached) return cached
  const routes = new Map<string, SplitRoute>()
  for (const split of path.splits) {
    const route = compileRoute(path, split)
    if (route) routes.set(split.id, route)
  }
  layouts.set(path, routes)
  return routes
}

/** Signed short sample delta across a closed trunk's authored seam. */
export function signedTrunkSampleDelta(path: RoadPath, from: number, to: number): number {
  const delta = to - from
  const count = path.points.length
  if (!path.closed || Math.abs(delta) <= count / 2) return delta
  return delta - Math.sign(delta) * count
}

export function mappedSplitIndex(route: SplitRoute, arm: SplitArm, distance: number): number {
  const length = route[arm].totalLength
  const fraction = length > 0 ? clamp(distance / length, 0, 1) : 0
  return route.split.entryIndex + fraction * (route.split.exitIndex - route.split.entryIndex)
}
