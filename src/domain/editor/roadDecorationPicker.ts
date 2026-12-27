import { ROAD_GEOMETRY } from '@/domain/config'
import { clamp } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/model'
import type { RoadPath, RoadPathPoint } from '@/domain/track/roadPathTypes'

type DecorationRoadPath = Pick<RoadPath, 'points' | 'closed'>
type RoadEdge = { readonly start: RoadPathPoint; readonly end: RoadPathPoint; readonly index: number }
type DecorationSectionPicker = (target: Vector2) => number
const ROAD_DECORATION_CELL_SIZE = ROAD_GEOMETRY.surfaceWidth
const HALF_WIDTH_RATIO = 0.5
const ROAD_DECORATION_RADIUS = ROAD_GEOMETRY.surfaceWidth * HALF_WIDTH_RATIO
const ROAD_DECORATION_RADIUS_SQUARED = ROAD_DECORATION_RADIUS * ROAD_DECORATION_RADIUS
const roadDecorationPickers = new WeakMap<DecorationRoadPath, DecorationSectionPicker>()

function roadDecorationCell(value: number): number {
  return Math.floor(value / ROAD_DECORATION_CELL_SIZE)
}

function indexRoadDecorationEdges(path: DecorationRoadPath): ReadonlyMap<string, readonly RoadEdge[]> {
  const cells = new Map<string, RoadEdge[]>()
  const count = path.closed ? path.points.length : path.points.length - 1
  for (let index = 0; index < count; index += 1) {
    const start = path.points[index]
    const end = path.points[(index + 1) % path.points.length]
    if (start && end) addRoadDecorationEdge(cells, { start, end, index })
  }
  return cells
}

function addRoadDecorationEdge(cells: Map<string, RoadEdge[]>, edge: RoadEdge): void {
  const { start, end } = edge
  const left = roadDecorationCell(Math.min(start.x, end.x) - ROAD_DECORATION_RADIUS)
  const right = roadDecorationCell(Math.max(start.x, end.x) + ROAD_DECORATION_RADIUS)
  const top = roadDecorationCell(Math.min(start.y, end.y) - ROAD_DECORATION_RADIUS)
  const bottom = roadDecorationCell(Math.max(start.y, end.y) + ROAD_DECORATION_RADIUS)
  for (let row = top; row <= bottom; row += 1) {
    for (let column = left; column <= right; column += 1) {
      const key = `${column},${row}`
      const cell = cells.get(key)
      if (cell) cell.push(edge)
      else cells.set(key, [edge])
    }
  }
}

function nearestDecorationSection(
  edges: readonly RoadEdge[], target: Vector2, openEndIndex: number,
): number {
  let nearest = -1
  let best = Number.POSITIVE_INFINITY
  for (const { start, end, index } of edges) {
    const dx = end.x - start.x
    const dy = end.y - start.y
    const lengthSquared = dx * dx + dy * dy
    if (lengthSquared === 0) continue
    const x = target.x - start.x
    const y = target.y - start.y
    const projection = (x * dx + y * dy) / lengthSquared
    const ratio = clamp(projection, 0, 1)
    const offsetX = x - ratio * dx
    const offsetY = y - ratio * dy
    const candidate = offsetX * offsetX + offsetY * offsetY
    if (candidate > ROAD_DECORATION_RADIUS_SQUARED || candidate >= best) continue
    best = candidate
    // The ribbon has flat caps at the open start and finish.
    const beyondStart = openEndIndex > 0 && index === 0 && projection < 0
    const beyondFinish = index + 1 === openEndIndex && projection > 1
    nearest = beyondStart || beyondFinish ? -1 : start.segment
  }
  return nearest
}

/** Pick the authored section of the nearest road edge on the rendered centerline. */
export function roadDecorationSectionPicker(path: DecorationRoadPath): DecorationSectionPicker {
  const cached = roadDecorationPickers.get(path)
  if (cached) return cached
  const cells = indexRoadDecorationEdges(path)
  const openEndIndex = path.closed ? -1 : path.points.length - 1
  const pick: DecorationSectionPicker = target => {
    const edges = cells.get(`${roadDecorationCell(target.x)},${roadDecorationCell(target.y)}`)
    return edges ? nearestDecorationSection(edges, target, openEndIndex) : -1
  }
  roadDecorationPickers.set(path, pick)
  return pick
}
