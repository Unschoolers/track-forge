import { clamp } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/model'
import type { RoadPath, RoadPathPoint } from '@/domain/track/roadPathTypes'
import { tangentAt } from '@/domain/track/trackGeometry'

export const LANDSCAPE_CELL_SIZE = 88
const TURN_SAMPLE_SPAN = 5

interface Cell {
  readonly column: number
  readonly row: number
}

/** Local queries over long, sparse routes never visit the empty center of the map. */
export class LandscapeGrid<T> {
  private readonly rows = new Map<number, Map<number, T[]>>()

  add(item: T, from: Vector2, to: Vector2 = from, margin = 0): void {
    this.scan(from, to, margin, (column, row) => {
      let columns = this.rows.get(row)
      if (!columns) {
        columns = new Map()
        this.rows.set(row, columns)
      }
      const items = columns.get(column)
      if (items) items.push(item)
      else columns.set(column, [item])
      return false
    })
  }

  some(position: Vector2, reach: number, predicate: (item: T) => boolean): boolean {
    return this.scan(position, position, reach, (column, row) =>
      this.rows.get(row)?.get(column)?.some(predicate) ?? false)
  }

  surroundingCells(radius: number): Iterable<Cell> {
    const cells = new Map<string, Cell>()
    for (const [row, columns] of this.rows) {
      for (const column of columns.keys()) collectNeighbors(cells, column, row, radius)
    }
    return cells.values()
  }

  private scan(from: Vector2, to: Vector2, margin: number, visit: (column: number, row: number) => boolean): boolean {
    const left = Math.floor((Math.min(from.x, to.x) - margin) / LANDSCAPE_CELL_SIZE)
    const right = Math.floor((Math.max(from.x, to.x) + margin) / LANDSCAPE_CELL_SIZE)
    const top = Math.floor((Math.min(from.y, to.y) - margin) / LANDSCAPE_CELL_SIZE)
    const bottom = Math.floor((Math.max(from.y, to.y) + margin) / LANDSCAPE_CELL_SIZE)
    // Imported controls can be far from the editor origin. Skip coordinates
    // where a one-cell step can no longer be represented as an integer.
    if (!Number.isSafeInteger(left) || !Number.isSafeInteger(right) ||
      !Number.isSafeInteger(top) || !Number.isSafeInteger(bottom)) return false
    for (let row = top; row <= bottom; row++) {
      for (let column = left; column <= right; column++) {
        if (visit(column, row)) return true
      }
    }
    return false
  }
}

function collectNeighbors(cells: Map<string, Cell>, column: number, row: number, radius: number): void {
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const x = column + dx
      const y = row + dy
      const key = `${x}:${y}`
      if (!cells.has(key)) cells.set(key, { column: x, row: y })
    }
  }
}

export interface LandscapeSegment {
  readonly start: Vector2
  readonly dx: number
  readonly dy: number
  readonly inverseLengthSquared: number
}

export function landscapeSegment(start: Vector2, end: Vector2): LandscapeSegment {
  const dx = end.x - start.x
  const dy = end.y - start.y
  return { start, dx, dy, inverseLengthSquared: 1 / (dx * dx + dy * dy) }
}

function projection(position: Vector2, segment: LandscapeSegment): number {
  const { start, dx, dy, inverseLengthSquared } = segment
  const dot = (position.x - start.x) * dx + (position.y - start.y) * dy
  return Number.isFinite(inverseLengthSquared) ? clamp(dot * inverseLengthSquared, 0, 1) : 0
}

export function distanceToLandscapeSegmentSquared(position: Vector2, segment: LandscapeSegment): number {
  const t = projection(position, segment)
  const x = position.x - segment.start.x - segment.dx * t
  const y = position.y - segment.start.y - segment.dy * t
  return x * x + y * y
}

/** Find the first road crossing across the verge from the nearest road. */
export function landscapePocketDepth(grid: LandscapeGrid<LandscapeRoad>, position: Vector2, outward: Vector2, reach: number): number {
  let depth = reach
  grid.some(position, reach, ({ start, dx, dy }) => {
    const x = start.x - position.x
    const y = start.y - position.y
    const from = x * outward.y - y * outward.x
    const to = from + dx * outward.y - dy * outward.x
    if (from * to > 0 || from === to) return false
    const fraction = from / (from - to)
    const crossing = (x + dx * fraction) * outward.x + (y + dy * fraction) * outward.y
    if (crossing > 0) depth = Math.min(depth, crossing)
    return false
  })
  return depth < reach ? depth : 0
}

interface LandscapeRoad extends LandscapeSegment {
  readonly path: RoadPath
  readonly index: number
  readonly structured: boolean
}

function addRoadSegment(grid: LandscapeGrid<LandscapeRoad>, path: RoadPath, start: RoadPathPoint, end: RoadPathPoint, index: number): void {
  const segment = landscapeSegment(start, end)
  if (!Number.isFinite(segment.inverseLengthSquared)) return
  const structured = start.structure !== 'surface' || end.structure !== 'surface'
  grid.add({ ...segment, path, index, structured }, start, end)
}

export function landscapeRoadGrid(main: RoadPath): LandscapeGrid<LandscapeRoad> {
  const grid = new LandscapeGrid<LandscapeRoad>()
  for (const path of [main, ...(main.splits ?? []).map(split => split.path)]) {
    const count = path.closed ? path.points.length : path.points.length - 1
    for (let index = 0; index < count; index++) {
      const start = path.points[index]
      const end = path.points[(index + 1) % path.points.length]
      if (start && end) addRoadSegment(grid, path, start, end, index)
    }
  }
  return grid
}

function bendTangent(path: RoadPath, index: number): Vector2 {
  const count = path.points.length
  const sample = path.closed ? ((index % count) + count) % count : clamp(index, 0, count - 1)
  return tangentAt(path, sample)
}

export function nearestLandscapeRoad(grid: LandscapeGrid<LandscapeRoad>, position: Vector2, reach: number) {
  const best: { distanceSquared: number; road?: LandscapeRoad } = { distanceSquared: reach * reach }
  grid.some(position, reach, road => {
    const distanceSquared = distanceToLandscapeSegmentSquared(position, road)
    if (distanceSquared < best.distanceSquared) {
      best.distanceSquared = distanceSquared
      best.road = road
    }
    return false
  })
  const { road, distanceSquared } = best
  if (!road) return undefined
  const t = projection(position, road)
  const dx = position.x - road.start.x - road.dx * t
  const dy = position.y - road.start.y - road.dy * t
  const before = bendTangent(road.path, road.index - TURN_SAMPLE_SPAN)
  const after = bendTangent(road.path, road.index + TURN_SAMPLE_SPAN)
  const turn = before.x * after.y - before.y * after.x
  const side = Math.sign(road.dx * dy - road.dy * dx)
  const distance = Math.sqrt(distanceSquared)
  return {
    distance,
    outward: distance > 0 ? { x: dx / distance, y: dy / distance } : { x: 0, y: 0 },
    tangent: bendTangent(road.path, road.index),
    curvature: Math.abs(turn),
    outsideTurn: Math.max(0, -turn * side),
  }
}
