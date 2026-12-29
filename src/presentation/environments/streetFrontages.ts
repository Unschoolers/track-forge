import { distance } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/geometry/vector2'
import { tangentAt } from '@/domain/track/pathBuilder'
import type { RoadPath } from '@/domain/track/roadPathTypes'
import { ZONE_CELL_SIZE, zoneCellKey } from '@/domain/track/sceneryZones'

export const FRONT_ROW_SETBACK = 125
export const CITY_WALK_WIDTH = 20

/** Measure on the offset curve itself. The outside of a bend has room for more façades. */
const ROWS = [
  { setback: FRONT_ROW_SETBACK, pitch: 99, phase: .5, parityOffset: 0 },
  { setback: 240, pitch: 123, phase: .25, parityOffset: 1 },
] as const
// Include sub-unit roundoff in the offset curve but exclude the 128-unit grid.
export const STREET_JOIN_REACH = Math.max(...ROWS.map(row => row.pitch)) + 1
const SIDES = [-1, 1]
export interface Frontage extends Vector2 {
  readonly setback: number
  readonly parity: number
}
type Lots = Map<string, Frontage>
type Row = (typeof ROWS)[number]

function reserve(lots: Lots, position: Vector2, row: Row, ordinal: number): number {
  const key = zoneCellKey(Math.floor(position.x / ZONE_CELL_SIZE), Math.floor(position.y / ZONE_CELL_SIZE))
  if (lots.has(key)) return ordinal
  lots.set(key, { ...position, setback: row.setback, parity: (ordinal + row.parityOffset) & 1 })
  return ordinal + 1
}

function traceRow(path: RoadPath, row: Row, side: number, lots: Lots): void {
  let previous: Vector2 | undefined
  let next = row.phase * row.pitch
  let ordinal = 0
  const offset = row.setback * side
  for (let i = 0; i < path.points.length + Number(path.closed); i++) {
    const index = i % path.points.length
    const center = path.points[index]
    if (!center) continue
    const tangent = tangentAt(path, index)
    const point = { x: center.x - offset * tangent.y, y: center.y + offset * tangent.x }
    const start = previous
    previous = point
    if (!start) continue
    const length = distance(start, point)
    // Never bridge a discontinuity in the offset curve at a hairpin.
    if (length > row.setback) continue
    while (next <= length) {
      const t = next / length
      ordinal = reserve(lots, { x: start.x + t * (point.x - start.x), y: start.y + t * (point.y - start.y) }, row, ordinal)
      next += row.pitch
    }
    next -= length
  }
}

const roads = new WeakMap<RoadPath, Lots>()

export function streetFrontages(path: RoadPath): ReadonlyMap<string, Frontage> {
  const cached = roads.get(path)
  if (cached) return cached
  const lots: Lots = new Map()
  const arms = [path, ...path.splits?.map(split => split.path) ?? []]
  for (const row of ROWS) {
    for (const arm of arms) {
      for (const side of SIDES) traceRow(arm, row, side, lots)
    }
  }
  roads.set(path, lots)
  return lots
}
