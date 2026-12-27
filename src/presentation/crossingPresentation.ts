import type { SurfaceId, Vector2 } from '@/domain/model'
import type { RoadPath } from '@/domain/track/pathBuilder'

export interface JunctionPrimitive {
  readonly kind: 'junction'
  readonly polygon: readonly Vector2[]
  readonly surface: SurfaceId
}

export function buildCrossingPresentation(
  path: RoadPath,
): readonly JunctionPrimitive[] {
  return path.crossings.flatMap((crossing) => {
    const point = path.points[crossing.firstPathIndex]
    return crossing.upperSegment === null && point
      ? [{
          kind: 'junction' as const,
          polygon: crossing.polygon,
          surface: point.surface,
        }]
      : []
  })
}


type MarkingMask = (start: Vector2, end: Vector2, width: number) => boolean
const CELL_SIZE = 256

function cellKey(x: number, y: number): string {
  return `${x}:${y}`
}

function visitCells(points: readonly Vector2[], padding: number, visit: (key: string) => void): void {
  const xs = points.map(point => point.x)
  const ys = points.map(point => point.y)
  for (let x = Math.floor((Math.min(...xs) - padding) / CELL_SIZE); x <= Math.floor((Math.max(...xs) + padding) / CELL_SIZE); x++) {
    for (let y = Math.floor((Math.min(...ys) - padding) / CELL_SIZE); y <= Math.floor((Math.max(...ys) + padding) / CELL_SIZE); y++) {
      visit(cellKey(x, y))
    }
  }
}

/** The canonical junction corners are counterclockwise. Clip the marking's
 * center segment against the four inward half planes, expanded by its radius. */
function touchesJunction(start: Vector2, end: Vector2, radius: number, polygon: readonly Vector2[]): boolean {
  let enter = 0
  let leave = 1
  for (let index = 0; index < polygon.length; index++) {
    const a = polygon[index]
    const b = polygon[(index + 1) % polygon.length]
    if (!a || !b) continue
    const dx = b.x - a.x
    const dy = b.y - a.y
    const margin = radius * Math.hypot(dx, dy)
    const from = dx * (start.y - a.y) - dy * (start.x - a.x) + margin
    const to = dx * (end.y - a.y) - dy * (end.x - a.x) + margin
    if (from < 0 && to < 0) return false
    if (from < 0) enter = Math.max(enter, from / (from - to))
    else if (to < 0) leave = Math.min(leave, from / (from - to))
    if (enter > leave) return false
  }
  return true
}

const masks = new WeakMap<RoadPath, MarkingMask>()

/** Reject decorative paint at ground-level junctions instead of covering
 * the already textured road. Build the spatial index once per committed path. */
export function junctionMarkingMask(path: RoadPath): MarkingMask {
  const cached = masks.get(path)
  if (cached) return cached
  const cells = new Map<string, JunctionPrimitive[]>()
  for (const junction of buildCrossingPresentation(path)) {
    visitCells(junction.polygon, 0, key => {
      const bucket = cells.get(key) ?? []
      bucket.push(junction)
      cells.set(key, bucket)
    })
  }
  const mask: MarkingMask = (start, end, width) => {
    if (cells.size === 0) return false
    let blocked = false
    visitCells([start, end], width / 2, key => {
      if (!blocked) blocked = cells.get(key)?.some(junction => touchesJunction(start, end, width / 2, junction.polygon)) ?? false
    })
    return blocked
  }
  masks.set(path, mask)
  return mask
}
