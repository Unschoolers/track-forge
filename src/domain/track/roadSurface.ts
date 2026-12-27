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

/** Vertex indices follow travel order. Segment ownership stays in authored order. */
export interface JumpLip {
  readonly crestHeight?: number
  readonly direction: 1 | -1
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
  atSegmentEnd(pathIndex: number, position?: Vector2, direction?: 1 | -1): RoadSurfaceSample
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

function jumpVertices(path: RoadStructurePath, run: StructureProfile['runs'][number], direction: 1 | -1) {
  const end = path.closed ? sampleIndex(path, run.endIndex + 1) : run.endIndex + 1
  if (direction === 1) return { startIndex: run.startIndex, beforeIndex: run.endIndex, afterIndex: end, landingIndex: end }
  return {
    startIndex: end, beforeIndex: sampleIndex(path, run.startIndex + 1),
    afterIndex: run.startIndex, landingIndex: sampleIndex(path, run.startIndex - 1),
  }
}

function buildJumpLips(path: RoadStructurePath, terrainSurface: TerrainSurface, structure: StructureProfile, direction: 1 | -1): JumpLip[] {
  return structure.runs.flatMap((run): JumpLip[] => {
    if (run.kind !== 'jump' || run.length <= 0) return []
    const { startIndex, beforeIndex, afterIndex, landingIndex } = jumpVertices(path, run, direction)
    const before = path.points[beforeIndex]
    const after = path.points[afterIndex]
    if (!before || !after || path.points[landingIndex]?.structure !== 'surface') return []
    const length = Math.hypot(after.x - before.x, after.y - before.y)
    if (length < 0.001) return []
    const height = terrainSurface.heightAt(after) + WORLD_ELEVATION.levelHeight
    const grade = Math.atan2(height - terrainSurface.heightAt(before) - structure.at(beforeIndex).height, length)
    return [{
      runId: run.id, direction, startIndex, length: run.length, beforeIndex, afterIndex,
      center: { x: after.x, y: after.y },
      tangent: { x: (after.x - before.x) / length, y: (after.y - before.y) / length },
      segmentLength: length, height, grade,
    }]
  })
}

interface RampBase {
  readonly start: number
  readonly end: number
  readonly grade: number
}

// Only formerly invalid lips need a raised deck. Walk in driving order so the
// ramp keeps climbing when smoothed ground falls away beyond the hilltop.
// Key by incoming segment, never the ordinary road on the far side of the lip.
function supportCrest(path: RoadStructurePath, terrain: TerrainSurface, lip: JumpLip, bases: Map<number, RampBase>): JumpLip {
  if (lip.grade > 0) return lip
  let index = lip.startIndex
  let crest = terrain.heightAt(path.points[index] ?? lip.center)
  const rise = WORLD_ELEVATION.levelHeight / lip.length
  for (let count = 0; count < path.points.length && index !== lip.afterIndex; count++) {
    const next = sampleIndex(path, index + lip.direction)
    const from = path.points[index]
    const to = path.points[next]
    if (!from || !to) break
    const height = Math.max(crest, terrain.heightAt(to))
    const length = Math.hypot(to.x - from.x, to.y - from.y)
    const grade = lip.direction * Math.atan2(height - crest + length * rise, length)
    if (lip.direction === 1) bases.set(index, { start: crest, end: height, grade })
    else bases.set(next, { start: height, end: crest, grade })
    crest = height
    index = next
  }
  return { ...lip, crestHeight: crest, height: crest + WORLD_ELEVATION.levelHeight, grade: Math.atan(rise) }
}

function deckLift(base: RampBase | undefined, ratio: number, terrainHeight: number): number {
  return base ? Math.max(0, base.start + (base.end - base.start) * ratio - terrainHeight) : 0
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
  const incoming = lip.direction === 1 ? lip.beforeIndex : lip.afterIndex
  const count = path.closed ? path.points.length : incoming + 1
  for (let offset = 0; offset < count; offset++) {
    const index = sampleIndex(path, incoming - offset * lip.direction)
    const start = path.points[index]
    const end = path.points[sampleIndex(path, index + 1)]
    if (!start || !end || start.structure !== 'jump') break
    if (distanceFromJumpLip(path, index, lip) > ROAD_GEOMETRY.onRoadRadius + lip.segmentLength) break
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
    const index = lip.direction === 1 ? lip.afterIndex : sampleIndex(path, lip.afterIndex - 1)
    const start = path.points[index]
    const end = path.points[sampleIndex(path, index + 1)]
    if (start && end) return { index, ratio: projectOntoSegment(position, start, end).ratio }
  }
  return segment
}

function createGradeSampler(
  path: RoadStructurePath,
  composed: readonly ComposedSurfaceSample[],
  jumpRuns: ReadonlyMap<string, StructureProfile['runs'][number]>,
  jumpDirection: 1 | -1,
): (pathIndex: number) => number {
  const jumpAt = (sample?: ComposedSurfaceSample) =>
    sample?.structureRunId ? jumpRuns.get(sample.structureRunId) : undefined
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
    const currentJump = jumpAt(composed[index])
    if (currentJump || jumpAt(before) || jumpAt(after)) {
      return Math.atan2(after.terrainHeight - before.terrainHeight, horizontalDistance) +
        (currentJump && currentJump.length > 0 ? jumpDirection * Math.atan2(WORLD_ELEVATION.levelHeight, currentJump.length) : 0)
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

function composeRoadSamples(
  path: RoadStructurePath, terrainSurface: TerrainSurface, structure: StructureProfile,
  bases: ReadonlyMap<number, RampBase>,
): ComposedSurfaceSample[] {
  return path.points.map((point, index) => {
    const terrainHeight = terrainSurface.heightAt(point)
    const relative = structure.at(index)
    const structureHeight = relative.height + deckLift(bases.get(index), 0, terrainHeight)
    return {
      terrainHeight,
      structureHeight,
      height: terrainHeight + structureHeight,
      material: terrainSurface.materialAt(point),
      structureRunId: relative.runId,
    }
  })
}

export function buildRoadSurfaceProfile(
  path: RoadStructurePath,
  terrainSurface: TerrainSurface,
  reversed = false,
): RoadSurfaceProfile {
  const jumpDirection = path.closed && reversed ? -1 : 1
  const structure = buildRoadStructureProfile(path, jumpDirection)
  const bases = new Map<number, RampBase>()
  const jumpLips = buildJumpLips(path, terrainSurface, structure, jumpDirection)
    .map(lip => supportCrest(path, terrainSurface, lip, bases))
  const composed = composeRoadSamples(path, terrainSurface, structure, bases)
  const jumpRuns = new Map(structure.runs.filter(run => run.kind === 'jump').map(run => [run.id, run]))
  const jumpLipIndex = createJumpLipIndex(path, jumpLips)
  const calculateGrade = createGradeSampler(path, composed, jumpRuns, jumpDirection)
  const samples: readonly RoadSurfaceSample[] = composed.map(
    (sample, index) => ({ ...sample, grade: bases.get(index)?.grade ?? calculateGrade(index) }),
  )
  const gradeAt = (pathIndex: number): number => samples[sampleIndex(path, pathIndex)]?.grade ?? 0
  const sampleTerrain = createTerrainSampler(terrainSurface)
  // Only empty terrain without structures has a position-independent road profile.
  const flat = !structure.runs.length && terrainSurface.authoredCellCount === 0
  const segmentGrade = (index: number, ratio: number, runId: string | null) => {
    const start = samples[index]?.grade ?? 0
    if (runId && jumpRuns.has(runId)) return start
    // The reverse landing ends at the raised vertex in authored order.
    // Keep its grade separate from the ramp directly above it.
    const next = samples[sampleIndex(path, index + 1)]
    if (jumpDirection === -1 && next?.structureRunId && jumpRuns.has(next.structureRunId)) return start
    return start + ((next?.grade ?? start) - start) * ratio
  }
  return {
    jumpLips,
    atSegmentEnd(pathIndex: number, position?: Vector2, direction: 1 | -1 = 1): RoadSurfaceSample {
      const nextIndex = sampleIndex(path, pathIndex + direction)
      const index = direction === 1 ? sampleIndex(path, pathIndex) : nextIndex
      const point = position ?? path.points[nextIndex]
      if (!point) return { terrainHeight: 0, structureHeight: 0, height: 0, grade: 0, material: 'grass', structureRunId: null }
      const ratio = direction === 1 ? 1 : 0
      const relative = structure.at(index, ratio)
      const terrainHeight = terrainSurface.heightAt(point)
      const structureHeight = relative.height + deckLift(bases.get(index), ratio, terrainHeight)
      return {
        terrainHeight, structureHeight, height: terrainHeight + structureHeight,
        grade: gradeAt(index), material: terrainSurface.materialAt(point), structureRunId: relative.runId,
      }
    },
    at(pathIndex: number, position?: Vector2): RoadSurfaceSample {
      if (!position || flat) {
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
      const structureHeight = bases.size
        ? relative.height + deckLift(bases.get(segment.index), segment.ratio, terrainHeight)
        : relative.height
      return {
        terrainHeight,
        structureHeight,
        height: terrainHeight + structureHeight,
        grade: segmentGrade(segment.index, segment.ratio, relative.runId),
        material,
        structureRunId: relative.runId,
      }
    },
    gradeAt,
  }
}
