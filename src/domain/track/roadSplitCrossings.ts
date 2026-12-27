import { ROAD_GEOMETRY } from '@/domain/config'
import type { Vector2 } from '@/domain/model'
import type { CompiledSplit, RoadPath } from './roadPathTypes'

const CELL_SIZE = 24
const CROSSING_WORK_LIMIT = 100_000
const CROSSING_WORK_LIMIT_MESSAGE = 'Too many overlapping road segments to check the split'
const EPSILON = 0.000_001

interface Segment {
  readonly start: Vector2
  readonly end: Vector2
  readonly index: number
  readonly arm: RoadPath
}

function orientation(a: Vector2, b: Vector2, c: Vector2): number {
  const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
  return Math.abs(cross) <= EPSILON ? 0 : Math.sign(cross)
}

function rangeOverlap(a: number, b: number, c: number, d: number): number {
  return Math.min(Math.max(a, b), Math.max(c, d)) - Math.max(Math.min(a, b), Math.min(c, d))
}

function isCrossing(left: Segment, right: Segment, sharedEndpoint: boolean): boolean {
  const { start: a, end: b } = left
  const { start: c, end: d } = right
  const xOverlap = rangeOverlap(a.x, b.x, c.x, d.x)
  const yOverlap = rangeOverlap(a.y, b.y, c.y, d.y)
  if (xOverlap < -EPSILON || yOverlap < -EPSILON) return false
  const abc = orientation(a, b, c)
  const abd = orientation(a, b, d)
  if (sharedEndpoint) return abc === 0 && abd === 0 && Math.max(xOverlap, yOverlap) > EPSILON
  return abc * abd <= 0 && orientation(c, d, a) * orientation(c, d, b) <= 0
}

function sharesMouth(main: RoadPath, split: CompiledSplit, mainIndex: number, armIndex: number): boolean {
  const touchesEntry = armIndex === 0 && (mainIndex === split.entryIndex - 1 || mainIndex === split.entryIndex)
  const armLastIndex = split.path.points.length - 1
  const touchesExit = armIndex === armLastIndex - 1 &&
    (mainIndex === split.exitIndex - 1 || mainIndex === split.exitIndex)
  const closingMouth = main.closed && mainIndex === main.points.length - 1 && armIndex === 0 && split.entryIndex === 0
  return touchesEntry || touchesExit || closingMouth
}

function sharesEndpoint(main: RoadPath, split: CompiledSplit, left: Segment, right: Segment): boolean {
  if (right.arm === main) return sharesMouth(main, split, right.index, left.index)
  return right.arm === left.arm && right.index === left.index - 1
}

function* segments(arm: RoadPath): Generator<Segment> {
  const count = arm.points.length - (arm.closed ? 0 : 1)
  for (let index = 0; index < count; index++) {
    const start = arm.points[index]
    const end = arm.points[(index + 1) % arm.points.length]
    if (start && end) yield { index, start, end, arm }
  }
}

function* segmentCells({ start, end }: Segment): Generator<string> {
  const minX = Math.floor(Math.min(start.x, end.x) / CELL_SIZE)
  const maxX = Math.floor(Math.max(start.x, end.x) / CELL_SIZE)
  const minY = Math.floor(Math.min(start.y, end.y) / CELL_SIZE)
  const maxY = Math.floor(Math.max(start.y, end.y) / CELL_SIZE)
  for (let x = minX; x <= maxX; x++) {
    for (let y = minY; y <= maxY; y++) yield `${x}:${y}`
  }
}

function withinRadius(point: Vector2, { start, end }: Segment, radius: number): boolean {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const lengthSquared = dx * dx + dy * dy
  const projection = lengthSquared > 0
    ? Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared))
    : 0
  const projectedX = point.x - start.x - projection * dx
  const projectedY = point.y - start.y - projection * dy
  return projectedX * projectedX + projectedY * projectedY < radius * radius
}

class CrossingIndex {
  private readonly cells = new Map<string, Segment[]>()
  private pairChecks = 0

  add(segment: Segment, split?: CompiledSplit, main?: RoadPath): string | undefined {
    let message: string | undefined
    for (const key of segmentCells(segment)) {
      const neighbors = this.cells.get(key)
      if (!neighbors) {
        this.cells.set(key, [segment])
        continue
      }
      if (split && main && !message) message = this.compare(neighbors, segment, split, main)
      if (message === CROSSING_WORK_LIMIT_MESSAGE) return message
      neighbors.push(segment)
    }
    return message
  }

  roomToSteer(arm: RoadPath, main: RoadPath): boolean {
    return arm.points.some(point => !this.nearMain(point, main))
  }

  private nearMain(point: Vector2, main: RoadPath): boolean {
    // The two complete road ribbons need room to separate beyond their mouths.
    const radius = ROAD_GEOMETRY.surfaceWidth
    const start = { x: point.x - radius, y: point.y - radius }
    const end = { x: point.x + radius, y: point.y + radius }
    for (const key of segmentCells({ start, end, index: 0, arm: main })) {
      const neighbors = this.cells.get(key)
      if (neighbors?.some(segment => segment.arm === main && withinRadius(point, segment, radius))) return true
    }
    return false
  }

  private compare(neighbors: readonly Segment[], segment: Segment, split: CompiledSplit, main: RoadPath): string | undefined {
    for (const neighbor of neighbors) {
      this.pairChecks += 1
      if (this.pairChecks > CROSSING_WORK_LIMIT) return CROSSING_WORK_LIMIT_MESSAGE
      if (isCrossing(segment, neighbor, sharesEndpoint(main, split, segment, neighbor))) {
        return 'The alternate road crosses another road'
      }
    }
    return undefined
  }
}

interface SplitCrossingIssue {
  readonly split: CompiledSplit
  readonly message: string
  readonly position?: Vector2
}

/** Check only pairs involving an alternate. Legacy main-road crossings stay legal. */
export function* roadSplitCrossingIssues(main: RoadPath, splits: readonly CompiledSplit[]): Generator<SplitCrossingIssue, void> {
  const index = new CrossingIndex()
  for (const segment of segments(main)) index.add(segment)
  for (const split of splits) {
    if (yield* checkSplit(index, main, split)) return
  }
}

function* checkSplit(index: CrossingIndex, main: RoadPath, split: CompiledSplit): Generator<SplitCrossingIssue, boolean> {
  let reported = !index.roomToSteer(split.path, main)
  if (reported) yield { split, message: 'Draw the alternate road farther from the original' }
  for (const segment of segments(split.path)) {
    const message = reported ? index.add(segment) : index.add(segment, split, main)
    if (message) {
      yield { split, message, position: segment.start }
      if (message === CROSSING_WORK_LIMIT_MESSAGE) return true
      reported = true
    }
  }
  return false
}
