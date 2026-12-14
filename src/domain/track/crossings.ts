import { ROAD_GEOMETRY, WORLD_ELEVATION } from '@/domain/config'
import type {
  Vector2,
} from '@/domain/model'
import type {
  RoadPath,
  RoadPathPoint,
  TrackCrossing,
} from './roadPathTypes'

export type { TrackCrossing } from './roadPathTypes'

interface Intersection {
  readonly position: Vector2
  readonly leftRatio: number
  readonly rightRatio: number
}

interface SegmentCandidate {
  readonly index: number
  readonly start: RoadPathPoint
  readonly end: RoadPathPoint
}

export class CrossingWorkLimitError extends Error {
  constructor() {
    super('Track crossing analysis exceeds the permitted work budget.')
    this.name = 'CrossingWorkLimitError'
  }
}

export function crossingKey(firstSegment: number, secondSegment: number): string {
  return firstSegment < secondSegment
    ? `${firstSegment}:${secondSegment}`
    : `${secondSegment}:${firstSegment}`
}

function cross(left: Vector2, right: Vector2): number {
  return left.x * right.y - left.y * right.x
}

function subtract(left: Vector2, right: Vector2): Vector2 {
  return { x: left.x - right.x, y: left.y - right.y }
}

function normalize(vector: Vector2): Vector2 {
  const length = Math.max(0.0001, Math.hypot(vector.x, vector.y))
  return { x: vector.x / length, y: vector.y / length }
}

function segmentIntersection(
  leftStart: Vector2,
  leftEnd: Vector2,
  rightStart: Vector2,
  rightEnd: Vector2,
): Intersection | undefined {
  const left = subtract(leftEnd, leftStart)
  const right = subtract(rightEnd, rightStart)
  const denominator = cross(left, right)
  const scale = Math.max(
    0.0001,
    Math.hypot(left.x, left.y) * Math.hypot(right.x, right.y),
  )
  if (Math.abs(denominator) / scale < 0.25) return undefined
  const offset = subtract(rightStart, leftStart)
  const leftRatio = cross(offset, right) / denominator
  const rightRatio = cross(offset, left) / denominator
  const epsilon = 0.001
  if (
    leftRatio <= epsilon ||
    leftRatio >= 1 - epsilon ||
    rightRatio <= epsilon ||
    rightRatio >= 1 - epsilon
  ) {
    return undefined
  }
  return {
    position: {
      x: leftStart.x + left.x * leftRatio,
      y: leftStart.y + left.y * leftRatio,
    },
    leftRatio,
    rightRatio,
  }
}

function lineIntersection(
  leftPoint: Vector2,
  leftDirection: Vector2,
  rightPoint: Vector2,
  rightDirection: Vector2,
): Vector2 {
  const denominator = cross(leftDirection, rightDirection)
  const ratio =
    cross(subtract(rightPoint, leftPoint), rightDirection) / denominator
  return {
    x: leftPoint.x + leftDirection.x * ratio,
    y: leftPoint.y + leftDirection.y * ratio,
  }
}

function intersectionPolygon(
  position: Vector2,
  firstTangent: Vector2,
  secondTangent: Vector2,
): readonly [Vector2, Vector2, Vector2, Vector2] {
  const halfWidth = ROAD_GEOMETRY.surfaceWidth / 2
  const firstNormal = { x: -firstTangent.y, y: firstTangent.x }
  const secondNormal = { x: -secondTangent.y, y: secondTangent.x }
  const corners: Vector2[] = []
  for (const firstSign of [-1, 1] as const) {
    for (const secondSign of [-1, 1] as const) {
      corners.push(
        lineIntersection(
          {
            x: position.x + firstNormal.x * halfWidth * firstSign,
            y: position.y + firstNormal.y * halfWidth * firstSign,
          },
          firstTangent,
          {
            x: position.x + secondNormal.x * halfWidth * secondSign,
            y: position.y + secondNormal.y * halfWidth * secondSign,
          },
          secondTangent,
        ),
      )
    }
  }
  corners.sort(
    (left, right) =>
      Math.atan2(left.y - position.y, left.x - position.x) -
      Math.atan2(right.y - position.y, right.x - position.x),
  )
  const [first, second, third, fourth] = corners
  if (!first || !second || !third || !fourth) {
    throw new Error('Crossing polygon requires four corners')
  }
  return [first, second, third, fourth]
}

function sourceSegmentsAdjacent(
  first: number,
  second: number,
  sourceSegmentCount: number,
  closed: boolean,
): boolean {
  const difference = Math.abs(first - second)
  return difference <= 1 || (closed && difference === sourceSegmentCount - 1)
}

function indexSegment(cells: Map<string, SegmentCandidate[]>, segment: SegmentCandidate): void {
  const { start, end } = segment
  const cellSize = 24
  const minX = Math.floor(Math.min(start.x, end.x) / cellSize)
  const maxX = Math.floor(Math.max(start.x, end.x) / cellSize)
  const minY = Math.floor(Math.min(start.y, end.y) / cellSize)
  const maxY = Math.floor(Math.max(start.y, end.y) / cellSize)
  for (let x = minX; x <= maxX; x += 1) {
    for (let y = minY; y <= maxY; y += 1) {
      const key = `${x}:${y}`
      const contents = cells.get(key)
      if (contents) contents.push(segment)
      else cells.set(key, [segment])
    }
  }
}

function collectCellPairs(
  contents: readonly SegmentCandidate[],
  pairs: Map<string, [SegmentCandidate, SegmentCandidate]>,
  pairChecks: number,
  maximumPairChecks: number,
  route: { readonly segmentCount: number; readonly closed: boolean },
): number {
  for (let left = 0; left < contents.length; left += 1) {
    for (let right = left + 1; right < contents.length; right += 1) {
      if (++pairChecks > maximumPairChecks) throw new CrossingWorkLimitError()
      collectPair(contents[left], contents[right], pairs, route)
    }
  }
  return pairChecks
}

function collectPair(
  first: SegmentCandidate | undefined,
  second: SegmentCandidate | undefined,
  pairs: Map<string, [SegmentCandidate, SegmentCandidate]>,
  route: { readonly segmentCount: number; readonly closed: boolean },
): void {
  if (!first || !second) return
  const low = first.index < second.index ? first : second
  const high = first.index < second.index ? second : first
  if (!sourceSegmentsAdjacent(low.index, high.index, route.segmentCount, route.closed)) {
    pairs.set(`${low.index}:${high.index}`, [low, high])
  }
}

function crossingCandidates(
  path: Pick<RoadPath, 'points' | 'closed'>,
  maximumPairChecks: number,
): readonly [SegmentCandidate, SegmentCandidate][] {
  const segmentCount = path.closed ? path.points.length : path.points.length - 1
  // Resampled segments are roughly six units long; the spatial grid bounds pair work.
  const cells = new Map<string, SegmentCandidate[]>()
  for (let index = 0; index < segmentCount; index += 1) {
    const start = path.points[index]
    const end = path.points[(index + 1) % path.points.length]
    if (start && end) indexSegment(cells, { index, start, end })
  }
  const pairs = new Map<string, [SegmentCandidate, SegmentCandidate]>()
  let pairChecks = 0
  const route = { segmentCount, closed: path.closed }
  for (const contents of cells.values()) {
    pairChecks = collectCellPairs(contents, pairs, pairChecks, maximumPairChecks, route)
  }
  return [...pairs.values()]
}

function buildCrossing(
  key: string,
  path: Pick<RoadPath, 'roadSurface'>,
  left: SegmentCandidate,
  right: SegmentCandidate,
  hit: Intersection,
): TrackCrossing {
  const [first, second] = left.start.segment < right.start.segment ? [left, right] : [right, left]
  const firstSegment = first.start.segment
  const secondSegment = second.start.segment
  const firstPathIndex = first.index
  const secondPathIndex = second.index
  const firstTangent = normalize(subtract(first.end, first.start))
  const secondTangent = normalize(subtract(second.end, second.start))
  const firstHeight = path.roadSurface.at(firstPathIndex, hit.position).height
  const secondHeight = path.roadSurface.at(secondPathIndex, hit.position).height
  const heightDifference = firstHeight - secondHeight
  const upperSegment = Math.abs(heightDifference) < WORLD_ELEVATION.levelHeight * 0.08
    ? null : heightDifference > 0 ? firstSegment : secondSegment
  const upperPathIndex = upperSegment === firstSegment ? firstPathIndex
    : upperSegment === secondSegment ? secondPathIndex : null
  const sine = Math.max(0.25, Math.abs(cross(firstTangent, secondTangent)))
  return {
    key, position: hit.position, firstSegment, secondSegment, firstPathIndex, secondPathIndex,
    firstTangent, secondTangent, firstSurface: first.start.surface, secondSurface: second.start.surface,
    polygon: intersectionPolygon(hit.position, firstTangent, secondTangent),
    bridgeHalfLength: ROAD_GEOMETRY.surfaceWidth / (2 * sine) + 24,
    upperSegment, firstHeight, secondHeight, upperPathIndex,
  }
}

export function detectTrackCrossings(
  path: Pick<
    RoadPath,
    'points' | 'closed' | 'totalLength' | 'roadSurface'
  >,
  maximumPairChecks = Infinity,
): readonly TrackCrossing[] {
  if (path.points.length < 4) return []
  const sourceSegmentCount =
    Math.max(...path.points.map((point) => point.segment)) + 1
  const byKey = new Map<string, TrackCrossing>()
  for (const [left, right] of crossingCandidates(path, maximumPairChecks)) {
    const leftSource = left.start.segment
    const rightSource = right.start.segment
    if (sourceSegmentsAdjacent(leftSource, rightSource, sourceSegmentCount, path.closed)) continue
    const key = crossingKey(leftSource, rightSource)
    if (byKey.has(key)) continue
    const hit = segmentIntersection(left.start, left.end, right.start, right.end)
    if (hit) byKey.set(key, buildCrossing(key, path, left, right, hit))
  }
  return [...byKey.values()]
}
