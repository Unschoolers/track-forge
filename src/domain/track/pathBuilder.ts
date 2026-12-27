import { distance } from '@/domain/geometry/math'
import { ROAD_GEOMETRY, TRACK_CLOSE_DISTANCE } from '@/domain/config'
import type {
  RouteKind,
  TerrainMap,
  TrackPoint,
  Vector2,
} from '@/domain/model'
import {
  compileTerrainSurface,
  type TerrainSurface,
} from '@/domain/terrain/terrainSurface'
import {
  detectTrackCrossings,
} from '@/domain/track/crossings'
import {
  buildRoadSurfaceProfile,
} from '@/domain/track/roadSurface'

import type { RoadPath, RoadPathPoint, NearestPathPoint } from './roadPathTypes'
export type { RoadPath, RoadPathPoint, NearestPathPoint } from './roadPathTypes'

interface PathControl {
  readonly point: TrackPoint
  readonly sourceIndex: number
  readonly tangent?: Vector2
}

type EndpointTangents = readonly [Vector2, Vector2]

/** Stable identifier shared by compiled and authored road-section workflows. */
export function trackPointSectionId(
  point: Pick<TrackPoint, 'id'>,
  index: number,
): string {
  return point.id ?? `section-${index}`
}

function segmentFraction(start: number, end: number, target: number): number {
  return end > start ? (target - start) / (end - start) : 0
}

function resampleByDistance(
  samples: readonly RoadPathPoint[],
  totalLength: number,
  closed: boolean,
  spacing = 6,
): readonly RoadPathPoint[] {
  if (samples.length < 2 || totalLength <= spacing) return samples
  const count = closed
    ? Math.max(4, Math.ceil(totalLength / spacing))
    : Math.max(2, Math.ceil(totalLength / spacing) + 1)
  const result: RoadPathPoint[] = []
  let segmentIndex = 0
  for (let index = 0; index < count; index += 1) {
    const target = closed
      ? (index / count) * totalLength
      : (index / (count - 1)) * totalLength
    while (
      segmentIndex < samples.length - 1 &&
      (samples[segmentIndex + 1]?.distance ?? totalLength) < target
    ) {
      segmentIndex += 1
    }
    const start = samples[segmentIndex]
    const end =
      samples[segmentIndex + 1] ?? (closed ? samples[0] : samples.at(-1))
    if (!start || !end) continue
    const endDistance = segmentIndex + 1 < samples.length ? end.distance : totalLength
    const ratio = segmentFraction(start.distance, endDistance, target)
    result.push({
      x: start.x + (end.x - start.x) * ratio,
      y: start.y + (end.y - start.y) * ratio,
      surface: start.surface,
      segment: start.segment,
      sectionId: start.sectionId,
      structure: start.structure,
      distance: target,
    })
  }
  return result
}

function sampleRoadSegment(
  samples: RoadPathPoint[],
  controls: readonly PathControl[],
  index: number,
  closed: boolean,
  totalLength: number,
): number {
  const count = controls.length
  const previousIndex = closed ? (index - 1 + count) % count : Math.max(0, index - 1)
  const nextIndex = closed ? (index + 1) % count : index + 1
  const followingIndex = closed ? (index + 2) % count : Math.min(count - 1, index + 2)
  const previous = controls[previousIndex]
  const start = controls[index]
  const end = controls[nextIndex]
  const following = controls[followingIndex]
  if (!previous || !start || !end || !following) return totalLength
  const divisions = Math.max(4, Math.ceil(distance(start.point, end.point) / 9))
  const curve = roadCurve(previous.point, start.point, end.point, following.point, [start.tangent, end.tangent])
  for (let step = 0; step < divisions; step += 1) {
    const position = curve(step / divisions)
    const prior = samples.at(-1)
    if (prior) totalLength += distance(prior, position)
    samples.push({
      ...position,
      surface: start.point.surface,
      distance: totalLength,
      segment: start.sourceIndex,
      sectionId: trackPointSectionId(start.point, start.sourceIndex),
      structure: start.point.structure ?? 'surface',
    })
  }
  return totalLength
}

function normalizePathControls(
  points: readonly TrackPoint[],
  closed: boolean,
  tangents?: EndpointTangents,
): readonly PathControl[] {
  const rawCount = closed ? points.length - 1 : points.length
  const minimumSpacing = ROAD_GEOMETRY.surfaceWidth * 0.48
  const controls: PathControl[] = []
  for (let index = 0; index < rawCount; index += 1) {
    const point = points[index]
    if (!point) continue
    const previous = controls.at(-1)
    const isEndpoint = !closed && (index === 0 || index === rawCount - 1)
    if (
      previous &&
      !isEndpoint &&
      distance(previous.point, point) < minimumSpacing
    ) {
      continue
    }
    const tangent = endpointTangent(index, rawCount, tangents)
    controls.push({ point, sourceIndex: index, ...(tangent ? { tangent } : {}) })
  }
  return controls
}

function endpointTangent(index: number, count: number, tangents: EndpointTangents | undefined): Vector2 | undefined {
  if (!tangents) return undefined
  return index === 0 ? tangents[0] : index === count - 1 ? tangents[1] : undefined
}

function boundedTangent(
  before: Vector2,
  point: Vector2,
  after: Vector2,
  [segmentStart, segmentEnd]: readonly [Vector2, Vector2],
  tension: number,
): Vector2 {
  const chord = {
    x: segmentEnd.x - segmentStart.x,
    y: segmentEnd.y - segmentStart.y,
  }
  const chordLength = Math.max(0.001, Math.hypot(chord.x, chord.y))
  let direction = {
    x: after.x - before.x,
    y: after.y - before.y,
  }
  let directionLength = Math.hypot(direction.x, direction.y)
  if (directionLength < 0.001) {
    direction = chord
    directionLength = chordLength
  }
  const previousLength = distance(before, point)
  const nextLength = distance(point, after)
  const neighborLength = Math.min(
    previousLength > 0.001 ? previousLength : chordLength,
    nextLength > 0.001 ? nextLength : chordLength,
  )
  const tensionScale = 0.35 + Math.max(0, Math.min(1, tension)) * 1.3
  const magnitude =
    Math.min(chordLength * 0.65, neighborLength * 0.65) * tensionScale
  let tangent = {
    x: (direction.x / directionLength) * magnitude,
    y: (direction.y / directionLength) * magnitude,
  }
  if (tangent.x * chord.x + tangent.y * chord.y < 0) {
    tangent = {
      x: (chord.x / chordLength) * magnitude,
      y: (chord.y / chordLength) * magnitude,
    }
  }
  return tangent
}

function cubicBezier(
  start: Vector2,
  startControl: Vector2,
  endControl: Vector2,
  end: Vector2,
  t: number,
): Vector2 {
  const inverse = 1 - t
  const inverse2 = inverse * inverse
  const t2 = t * t
  return {
    x:
      inverse2 * inverse * start.x +
      3 * inverse2 * t * startControl.x +
      3 * inverse * t2 * endControl.x +
      t2 * t * end.x,
    y:
      inverse2 * inverse * start.y +
      3 * inverse2 * t * startControl.y +
      3 * inverse * t2 * endControl.y +
      t2 * t * end.y,
  }
}

function roadCurve(
  p0: TrackPoint, p1: TrackPoint, p2: TrackPoint, p3: TrackPoint,
  tangents?: readonly [Vector2 | undefined, Vector2 | undefined],
): (t: number) => Vector2 {
  const startTangent = controlTangent(p0, p1, p2, [p1, p2], tangents?.[0])
  const endTangent = controlTangent(p1, p2, p3, [p1, p2], tangents?.[1])
  const startControl = { x: p1.x + startTangent.x / 3, y: p1.y + startTangent.y / 3 }
  const endControl = { x: p2.x - endTangent.x / 3, y: p2.y - endTangent.y / 3 }
  return t => cubicBezier(p1, startControl, endControl, p2, t)
}

function controlTangent(
  before: TrackPoint, point: TrackPoint, after: TrackPoint,
  segment: readonly [TrackPoint, TrackPoint], direction?: Vector2,
): Vector2 {
  if (direction) {
    const magnitude = distance(...segment)
    return { x: magnitude * direction.x, y: magnitude * direction.y }
  }
  return point.curve === 'corner'
    ? { x: 0, y: 0 }
    : boundedTangent(before, point, after, segment, point.tension ?? 0.5)
}

function closesRoad(
  routeKind: RouteKind, count: number, first: Vector2 | undefined, last: Vector2 | undefined,
): boolean {
  return routeKind === 'circuit' && count >= 3 && !!first && !!last &&
    distance(first, last) < TRACK_CLOSE_DISTANCE
}

/** A control contributes to at most four spline spans. Sample only those
 * spans for the editor overlay. Spacing normalization, elevation, crossing
 * detection and distance resampling belong to the committed road. */
export function previewRoadPointMove(
  points: readonly TrackPoint[], routeKind: RouteKind, index: number, position: Vector2,
): readonly (readonly Vector2[])[] {
  const original = points[index]
  if (!original || points.length < 2) return []
  const moved = { ...original, ...position }
  const at = (i: number) => i === index ? moved : points[i]
  const closed = closesRoad(routeKind, points.length, at(0), at(points.length - 1))
  const count = closed ? points.length - 1 : points.length
  // The closing control is a duplicate and has no span while the loop is closed.
  if (index >= count) return []
  const control = (i: number) => at(closed ? ((i % count) + count) % count : Math.max(0, Math.min(i, count - 1)))
  const first = closed ? index - 2 : Math.max(0, index - 2)
  const last = closed ? first + Math.min(4, count) - 1 : Math.min(count - 2, index + 1)
  const segments: Vector2[][] = []
  for (let i = first; i <= last; i++) {
    const p0 = control(i - 1)
    const p1 = control(i)
    const p2 = control(i + 1)
    const p3 = control(i + 2)
    if (!p0 || !p1 || !p2 || !p3) return []
    const curve = roadCurve(p0, p1, p2, p3)
    const divisions = Math.min(32, Math.max(4, Math.ceil(distance(p1, p2) / 9)))
    segments.push(Array.from({ length: divisions + 1 }, (_, step) => curve(step / divisions)))
  }
  return segments
}

function appendOpenRoadEnd(
  samples: RoadPathPoint[],
  controls: ReturnType<typeof normalizePathControls>,
  totalLength: number,
  segmentCount: number,
): number {
  const finalControl = controls.at(-1)
  const final = finalControl?.point
  const incomingControl = controls.at(-2) ?? finalControl
  const previous = samples.at(-1)
  if (final) {
    if (previous) totalLength += distance(previous, final)
    samples.push({
      ...final,
      surface: incomingControl?.point.surface ?? final.surface,
      distance: totalLength,
      segment:
        incomingControl?.sourceIndex ?? Math.max(0, segmentCount - 1),
      sectionId: trackPointSectionId(
        incomingControl?.point ?? final,
        incomingControl?.sourceIndex ?? Math.max(0, segmentCount - 1),
      ),
      structure: incomingControl?.point.structure ?? 'surface',
    })
  }
  return totalLength
}

function sampleRoadCenterline(points: readonly TrackPoint[], routeKind: RouteKind, tangents?: EndpointTangents): Pick<RoadPath, 'points' | 'totalLength' | 'closed'> {
  const samples: RoadPathPoint[] = []
  let totalLength = 0
  const closed = closesRoad(routeKind, points.length, points[0], points.at(-1))
  const controls = normalizePathControls(points, closed, tangents)
  const count = controls.length
  const segmentCount = closed ? count : count - 1

  for (let index = 0; index < segmentCount; index += 1) {
    totalLength = sampleRoadSegment(samples, controls, index, closed, totalLength)
  }
  if (closed) {
    const firstSample = samples[0]
    const finalSample = samples.at(-1)
    if (firstSample && finalSample) {
      totalLength += distance(finalSample, firstSample)
    }
  } else {
    totalLength = appendOpenRoadEnd(samples, controls, totalLength, segmentCount)
  }
  return {
    points: resampleByDistance(samples, totalLength, closed),
    totalLength,
    closed,
  }
}

/** An alternate arm shares the main road's terrain and the direction at both mouths. */
export function buildRoadArmPath(
  points: readonly TrackPoint[], terrainSurface: TerrainSurface, tangents: EndpointTangents,
): RoadPath {
  const centerPath = sampleRoadCenterline(points, 'point-to-point', tangents)
  return {
    ...centerPath,
    terrainSurface,
    roadSurface: buildRoadSurfaceProfile(centerPath, terrainSurface),
    crossings: [],
  }
}

export function tangentAt(path: RoadPath, index: number): Vector2 {
  const count = path.points.length
  const current = path.points[index]
  const before = path.points[path.closed ? (index - 1 + count) % count : Math.max(0, index - 1)]
  const after = path.points[path.closed ? (index + 1) % count : Math.min(count - 1, index + 1)]
  if (!current || !before || !after) return { x: 1, y: 0 }
  const x = after.x - before.x
  const y = after.y - before.y
  const length = Math.hypot(x, y)
  return length > 0.000_1 ? { x: x / length, y: y / length } : { x: 1, y: 0 }
}

export function buildRoadPath(
  points: readonly TrackPoint[],
  terrain: TerrainMap,
  maximumCrossingPairChecks = Infinity,
  routeKind: RouteKind = 'circuit',
  reversed = false,
): RoadPath {
  if (points.length < 2) {
    const centerPath: readonly RoadPathPoint[] = []
    const terrainSurface = compileTerrainSurface(terrain, centerPath)
    const roadSurface = buildRoadSurfaceProfile(
      { points: centerPath, totalLength: 0, closed: false },
      terrainSurface,
    )
    return {
      points: centerPath,
      totalLength: 0,
      closed: false,
      terrainSurface,
      roadSurface,
      crossings: [],
    }
  }
  const centerPath = sampleRoadCenterline(points, routeKind)
  const terrainSurface = compileTerrainSurface(
    terrain,
    centerPath.points,
    centerPath.closed,
  )
  const roadSurface = buildRoadSurfaceProfile(centerPath, terrainSurface, reversed)
  const path = {
    ...centerPath,
    terrainSurface,
    roadSurface,
  }
  return {
    ...path,
    crossings: detectTrackCrossings(path, maximumCrossingPairChecks),
  }
}

export function nearestPathPoint(
  path: RoadPath,
  target: Vector2,
  start = 0,
  range = Number.POSITIVE_INFINITY,
): NearestPathPoint | undefined {
  let nearest: NearestPathPoint | undefined
  let upperBound = Number.POSITIVE_INFINITY
  const inspect = (index: number): void => {
    const point = path.points[index]
    if (!point) return
    const dx = target.x - point.x
    const dy = target.y - point.y
    // Either axis alone is a lower bound. Keep exact hypot and first-wins
    // traversal for the actual winner; never approximate the returned distance.
    if (nearest && (Math.abs(dx) > upperBound || Math.abs(dy) > upperBound)) return
    const candidateDistance = Math.hypot(dx, dy)
    if (!nearest || candidateDistance < nearest.distance) {
      nearest = { index, point, distance: candidateDistance }
      upperBound = Math.min(upperBound, candidateDistance)
    }
  }
  const seed = (index: number): void => {
    const point = path.points[index]
    if (point) upperBound = distance(point, target)
  }
  if (!Number.isFinite(range)) {
    path.points.forEach((_, index) => {
      inspect(index)
    })
  } else if (path.closed) {
    const count = path.points.length
    const center = ((Math.round(start) % count) + count) % count
    const radius = Math.min(count - 1, Math.max(0, Math.ceil(range)))
    seed(center)
    for (let offset = -radius; offset <= radius; offset += 1) {
      inspect((center + offset + count) % count)
    }
  } else {
    const from = Math.max(0, Math.floor(start - range))
    const to = Math.min(path.points.length - 1, Math.ceil(start + range))
    const center = Math.round(start)
    if (center >= from && center <= to) seed(center)
    for (let index = from; index <= to; index += 1) inspect(index)
  }
  return nearest
}
