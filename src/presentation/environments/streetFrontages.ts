import { distance } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/geometry/vector2'
import { tangentAt } from '@/domain/track/pathBuilder'
import type { RoadPath } from '@/domain/track/roadPathTypes'
import { ZONE_CELL_SIZE, zoneCellKey } from '@/domain/track/sceneryZones'

export const FRONT_ROW_SETBACK = 142
export const BACK_ROW_SETBACK = 264
export const CITY_WALK_WIDTH = 20
export const DOWNTOWN_WALK_WIDTH = 27
export const CITY_WALK_PADDING = 32

/** Measure on the offset curve itself. The outside of a bend has room for more façades. */
const DISTRICT_ROWS = [
  { setback: FRONT_ROW_SETBACK, pitch: 120, phase: .5, parityOffset: 0 },
  { setback: BACK_ROW_SETBACK, pitch: 123, phase: .25, parityOffset: 1 },
] as const
const FRONTAGE_ROWS = {
  district: DISTRICT_ROWS,
  roadside: [{ setback: 182, pitch: 182, phase: .5, parityOffset: 0 }],
  room: [{ setback: 246, pitch: 270, phase: .5, parityOffset: 0 }],
  grandstand: [{ setback: 125, pitch: 99, phase: .5, parityOffset: 0 }],
} as const
// Include sub-unit roundoff in the offset curve but exclude the 128-unit grid.
export const STREET_JOIN_REACH = Math.max(...DISTRICT_ROWS.map(row => row.pitch)) + 1
const SIDES = [-1, 1]
export type FrontageLayout = keyof typeof FRONTAGE_ROWS
export interface Frontage extends Vector2 {
  readonly setback: number
  readonly parity: number
}
export interface FrontageSpan { readonly start: number; readonly end: number }
type Spans = WeakMap<Vector2, FrontageSpan>
type Lots = Map<string, Frontage>
interface Layout {
  lots: Lots
  left: Spans
  right: Spans
}
type Row = (typeof FRONTAGE_ROWS)[FrontageLayout][number]

function reserve(lots: Lots, position: Vector2, row: Row, ordinal: number, setback: number): number {
  const key = zoneCellKey(Math.floor(position.x / ZONE_CELL_SIZE), Math.floor(position.y / ZONE_CELL_SIZE))
  if (lots.has(key)) return ordinal
  lots.set(key, { ...position, setback, parity: (ordinal + row.parityOffset) & 1 })
  return ordinal + 1
}

function traceRow(path: RoadPath, row: Row, side: number, layout: Layout, roadOffset: number): void {
  const { lots } = layout
  const spans = side > 0 ? layout.left : layout.right
  let previous: Vector2 | undefined
  let next = row.phase * row.pitch
  let ordinal = 0
  const setback = row.setback + roadOffset
  const offset = setback * side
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
    if (length > setback) continue
    // Zero is the shared property line. Preserve the empty addresses too,
    // so lighting, fence openings and planting survive a change of density.
    const from = path.points[i - 1]
    if (row === DISTRICT_ROWS[0] && from) {
      const startAt = row.phase * row.pitch - next
      spans.set(from, { start: startAt, end: startAt + length })
    }
    while (next <= length) {
      const t = next / length
      ordinal = reserve(lots, { x: start.x + t * (point.x - start.x), y: start.y + t * (point.y - start.y) }, row, ordinal, setback)
      next += row.pitch
    }
    next -= length
  }
}

const layouts = new WeakMap<RoadPath, Map<FrontageLayout, Layout>>()

function buildStreetLayout(path: RoadPath, kind: FrontageLayout, roadOffset: number): Layout {
  const layout: Layout = { lots: new Map(), left: new WeakMap(), right: new WeakMap() }
  const arms = [path, ...path.splits?.map(split => split.path) ?? []]
  for (const row of FRONTAGE_ROWS[kind]) {
    for (const arm of arms) {
      for (const side of SIDES) traceRow(arm, row, side, layout, roadOffset)
    }
  }
  return layout
}

function streetLayout(path: RoadPath, kind: FrontageLayout = 'district'): Layout {
  let cache = layouts.get(path)
  if (!cache) {
    cache = new Map()
    layouts.set(path, cache)
  }
  const cached = cache.get(kind)
  if (cached) return cached
  const layout = buildStreetLayout(path, kind, 0)
  cache.set(kind, layout)
  return layout
}

export function streetFrontages(path: RoadPath, kind: FrontageLayout = 'district', roadOffset = 0): ReadonlyMap<string, Frontage> {
  return (roadOffset ? buildStreetLayout(path, kind, roadOffset) : streetLayout(path, kind)).lots
}

export function streetSpan(path: RoadPath, from: Vector2, left: boolean): FrontageSpan | undefined {
  const layout = streetLayout(path)
  return (left ? layout.left : layout.right).get(from)
}
