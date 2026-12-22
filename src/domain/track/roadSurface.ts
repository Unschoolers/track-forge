import { ROAD_GEOMETRY, WORLD_ELEVATION } from '@/domain/config'
import { clamp } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/model'
import type {
  TerrainMaterial,
  TerrainSurface,
} from '@/domain/terrain/terrainSurface'
import {
  buildRoadStructureProfile,
  type RoadStructurePath,
} from '@/domain/track/roadStructureProfile'

export interface RoadSurfaceSample {
  readonly terrainHeight: number
  readonly structureHeight: number
  readonly height: number
  readonly grade: number
  readonly material: TerrainMaterial
  readonly structureRunId: string | null
}

export interface JumpLip {
  readonly runId: string
  readonly startIndex: number
  readonly length: number
  readonly beforeIndex: number
  readonly afterIndex: number
  readonly center: Vector2
  readonly tangent: Vector2
  /** Length of the incoming segment immediately before the lip. */
  readonly segmentLength: number
  readonly height: number
  readonly grade: number
}

export interface RoadSurfaceProfile {
  readonly jumpLips: readonly JumpLip[]
  /** Incoming side of a road boundary, including the raised side of a jump lip. */
  atSegmentEnd(pathIndex: number, position?: Vector2): RoadSurfaceSample
  at(pathIndex: number, position?: Vector2): RoadSurfaceSample
  gradeAt(pathIndex: number): number
}

function sampleIndex(path: RoadStructurePath, index: number): number {
  if (path.points.length === 0) return 0
  return path.closed
    ? ((index % path.points.length) + path.points.length) % path.points.length
    : Math.max(0, Math.min(path.points.length - 1, index))
}

function projectOntoSegment(position: Vector2, start: Vector2, end: Vector2) {
  const x = end.x - start.x
  const y = end.y - start.y
  const lengthSquared = x * x + y * y
  const dx = position.x - start.x
  const dy = position.y - start.y
  const ratio = lengthSquared > 0
    ? clamp((dx * x + dy * y) / lengthSquared, 0, 1)
    : 0
  return {
    ratio,
    distanceSquared: (dx - x * ratio) ** 2 + (dy - y * ratio) ** 2,
  }
}

function nearestRoadSegment(path: RoadStructurePath, index: number, position: Vector2) {
  const point = path.points[index]
  if (!point) return { index, ratio: 0 }
  const beforeIndex = sampleIndex(path, index - 1)
  const afterIndex = sampleIndex(path, index + 1)
  const before = projectOntoSegment(position, path.points[beforeIndex] ?? point, point)
  const after = projectOntoSegment(position, point, path.points[afterIndex] ?? point)
  // A nearest vertex can be on either end of the segment under the car.
  // Use the same segment from both ends so the ramp has no steps at midpoints.
  if (before.distanceSquared < after.distanceSquared && before.ratio < 1) {
    return { index: beforeIndex, ratio: before.ratio }
  }
  return after.ratio === 1
    ? { index: afterIndex, ratio: 0 }
    : { index, ratio: after.ratio }
}

type StructureProfile = ReturnType<typeof buildRoadStructureProfile>
type ComposedSurfaceSample = Omit<RoadSurfaceSample, 'grade'>

function buildJumpLips(path: RoadStructurePath, terrainSurface: TerrainSurface, structure: StructureProfile): JumpLip[] {
  return structure.runs.flatMap((run): JumpLip[] => {
    if (run.kind !== 'jump' || run.length <= 0) return []
    const afterIndex = run.endIndex + 1 < path.points.length ? run.endIndex + 1 : path.closed ? 0 : -1
    const before = path.points[run.endIndex]
    const after = path.points[afterIndex]
    if (!before || !after || after.structure !== 'surface') return []
    const length = Math.hypot(after.x - before.x, after.y - before.y)
    if (length < 0.001) return []
    const height = terrainSurface.heightAt(after) + WORLD_ELEVATION.levelHeight
    const grade = Math.atan2(height - terrainSurface.heightAt(before) - structure.at(run.endIndex).height, length)
    return [{
      runId: run.id, startIndex: run.startIndex, length: run.length, beforeIndex: run.endIndex, afterIndex,
      center: { x: after.x, y: after.y },
      tangent: { x: (after.x - before.x) / length, y: (after.y - before.y) / length },
      segmentLength: length, height, grade,
    }]
  })
}

/** Signed distance along and across the lip's launch direction. */
export function jumpLipCoordinates(lip: JumpLip, position: Vector2) {
  const x = position.x - lip.center.x
  const y = position.y - lip.center.y
  return {
    along: x * lip.tangent.x + y * lip.tangent.y,
    lateral: -x * lip.tangent.y + y * lip.tangent.x,
  }
}

export function distanceFromJumpLip(path: RoadStructurePath, index: number, lip: JumpLip): number {
  const distance = Math.abs((path.points[index]?.distance ?? 0) - (path.points[lip.afterIndex]?.distance ?? 0))
  return path.closed ? Math.min(distance, path.totalLength - distance) : distance
}

function indexJumpLipSide(path: RoadStructurePath, lip: JumpLip, direction: -1 | 1, result: Map<number, JumpLip>): void {
  // A nearest sample can be slightly further along the route than the actual
  // wheel contact. Bound the lookup to the local incoming and receiving arms.
  const radius = ROAD_GEOMETRY.onRoadRadius + lip.segmentLength
  for (let offset = 0; offset < path.points.length; offset++) {
    const rawIndex = lip.afterIndex + direction * offset
    if (!path.closed && (rawIndex < 0 || rawIndex >= path.points.length)) break
    const index = sampleIndex(path, rawIndex)
    const distance = distanceFromJumpLip(path, index, lip)
    if (distance > radius) break
    const existing = result.get(index)
    if (!existing || distance < distanceFromJumpLip(path, index, existing)) result.set(index, lip)
  }
}

function createJumpLipIndex(path: RoadStructurePath, lips: readonly JumpLip[]): ReadonlyMap<number, JumpLip> {
  const result = new Map<number, JumpLip>()
  for (const lip of lips) {
    indexJumpLipSide(path, lip, -1, result)
    indexJumpLipSide(path, lip, 1, result)
  }
  return result
}

function closestIncomingJumpSegment(path: RoadStructurePath, lip: JumpLip, position: Vector2) {
  let best: { index: number; ratio: number; distanceSquared: number } | undefined
  for (let offset = 0; offset < path.points.length; offset++) {
    if (!path.closed && offset > lip.beforeIndex) break
    const index = sampleIndex(path, lip.beforeIndex - offset)
    const start = path.points[index]
    const end = path.points[sampleIndex(path, index + 1)]
    if (!start || !end || start.structure !== 'jump') break
    if (offset > 0 && distanceFromJumpLip(path, index, lip) > ROAD_GEOMETRY.onRoadRadius + lip.segmentLength) break
    const projection = projectOntoSegment(position, start, end)
    if (!best || projection.distanceSquared < best.distanceSquared) best = { index, ...projection }
  }
  return best && best.distanceSquared <= ROAD_GEOMETRY.onRoadRadius ** 2 ? best : undefined
}

function resolveJumpBoundary(
  path: RoadStructurePath, structure: StructureProfile, segment: ReturnType<typeof nearestRoadSegment>,
  position: Vector2, lip: JumpLip | undefined,
): typeof segment {
  if (!lip) return segment
  const { along, lateral } = jumpLipCoordinates(lip, position)
  if (Math.abs(lateral) > ROAD_GEOMETRY.onRoadRadius || Math.abs(along) > ROAD_GEOMETRY.onRoadRadius + lip.segmentLength) return segment
  const runId = structure.at(segment.index, segment.ratio).runId
  // The ramp strip and curved receiving road can overlap in nearest-point
  // distance. Before the lip, retain the actual nearby ramp support rather
  // than dropping to a closer ordinary road sample on the receiving arm.
  if (along < 0 && runId === null) return closestIncomingJumpSegment(path, lip, position) ?? segment
  if (along >= 0 && runId === lip.runId) {
    const after = path.points[lip.afterIndex]
    const next = path.points[sampleIndex(path, lip.afterIndex + 1)]
    if (after && next) return { index: lip.afterIndex, ratio: projectOntoSegment(position, after, next).ratio }
  }
  return segment
}

function createGradeSampler(
  path: RoadStructurePath,
  composed: readonly ComposedSurfaceSample[],
  jumpRuns: ReadonlyMap<string, StructureProfile['runs'][number]>,
): (pathIndex: number) => number {
  return (pathIndex: number): number => {
    if (path.points.length < 2) return 0
    const index = sampleIndex(path, pathIndex)
    const beforeIndex = sampleIndex(path, index - 3)
    const afterIndex = sampleIndex(path, index + 3)
    const beforePoint = path.points[beforeIndex]
    const afterPoint = path.points[afterIndex]
    const before = composed[beforeIndex]
    const after = composed[afterIndex]
    if (!beforePoint || !afterPoint || !before || !after) return 0
    const horizontalDistance = Math.hypot(
      afterPoint.x - beforePoint.x,
      afterPoint.y - beforePoint.y,
    )
    if (horizontalDistance <= 0.000_1) return 0
    // A discontinuous lip must not contaminate the running grade on either side.
    const current = composed[index]
    const currentJump = current?.structureRunId ? jumpRuns.get(current.structureRunId) : undefined
    if (currentJump || (before.structureRunId && jumpRuns.has(before.structureRunId)) ||
        (after.structureRunId && jumpRuns.has(after.structureRunId))) {
      return Math.atan2(after.terrainHeight - before.terrainHeight, horizontalDistance) +
        (currentJump && currentJump.length > 0 ? Math.atan2(WORLD_ELEVATION.levelHeight, currentJump.length) : 0)
    }
    return Math.atan2(after.height - before.height, horizontalDistance)
  }
}

/** Terrain depends on exact planar position, not the selected deck or road arm. */
function createTerrainSampler(terrain: TerrainSurface) {
  let cached: { x: number; y: number; terrainHeight: number; material: TerrainMaterial } | undefined
  return (position: Vector2) => {
    if (!cached || !Object.is(cached.x, position.x) || !Object.is(cached.y, position.y)) {
      cached = { x: position.x, y: position.y, terrainHeight: terrain.heightAt(position), material: terrain.materialAt(position) }
    }
    return cached
  }
}

export function buildRoadSurfaceProfile(
  path: RoadStructurePath,
  terrainSurface: TerrainSurface,
): RoadSurfaceProfile {
  const structure = buildRoadStructureProfile(path)
  const composed = path.points.map((point, index) => {
    const terrainHeight = terrainSurface.heightAt(point)
    const relative = structure.at(index)
    return {
      terrainHeight,
      structureHeight: relative.height,
      height: terrainHeight + relative.height,
      material: terrainSurface.materialAt(point),
      structureRunId: relative.runId,
    }
  })
  const jumpRuns = new Map(structure.runs.filter(run => run.kind === 'jump').map(run => [run.id, run]))
  const jumpLips = buildJumpLips(path, terrainSurface, structure)
  const jumpLipIndex = createJumpLipIndex(path, jumpLips)
  const calculateGrade = createGradeSampler(path, composed, jumpRuns)
  const samples: readonly RoadSurfaceSample[] = composed.map(
    (sample, index) => ({ ...sample, grade: calculateGrade(index) }),
  )
  const gradeAt = (pathIndex: number): number => samples[sampleIndex(path, pathIndex)]?.grade ?? 0
  const sampleTerrain = createTerrainSampler(terrainSurface)
  return {
    jumpLips,
    atSegmentEnd(pathIndex: number, position?: Vector2): RoadSurfaceSample {
      const index = sampleIndex(path, pathIndex)
      const nextIndex = sampleIndex(path, index + 1)
      const point = position ?? path.points[nextIndex]
      if (!point) return { terrainHeight: 0, structureHeight: 0, height: 0, grade: 0, material: 'grass', structureRunId: null }
      const relative = structure.at(index, 1)
      const terrainHeight = terrainSurface.heightAt(point)
      return {
        terrainHeight, structureHeight: relative.height, height: terrainHeight + relative.height,
        grade: gradeAt(index), material: terrainSurface.materialAt(point), structureRunId: relative.runId,
      }
    },
    at(pathIndex: number, position?: Vector2): RoadSurfaceSample {
      if (!position) {
        return samples[sampleIndex(path, pathIndex)] ?? {
          terrainHeight: 0,
          structureHeight: 0,
          height: 0,
          grade: 0,
          material: 'grass',
          structureRunId: null,
        }
      }
      const index = sampleIndex(path, pathIndex)
      const nearest = structure.runs.length > 0
        ? nearestRoadSegment(path, index, position)
        : { index, ratio: 0 }
      const segment = resolveJumpBoundary(path, structure, nearest, position, jumpLipIndex.get(nearest.index))
      const relative = structure.at(segment.index, segment.ratio)
      const { terrainHeight, material } = sampleTerrain(position)
      const startGrade = samples[segment.index]?.grade ?? 0
      const endGrade = relative.runId && jumpRuns.has(relative.runId)
        ? startGrade : samples[sampleIndex(path, segment.index + 1)]?.grade ?? startGrade
      return {
        terrainHeight,
        structureHeight: relative.height,
        height: terrainHeight + relative.height,
        grade: startGrade + (endGrade - startGrade) * segment.ratio,
        material,
        structureRunId: relative.runId,
      }
    },
    gradeAt,
  }
}
