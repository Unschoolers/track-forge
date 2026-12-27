import { WORLD_ELEVATION } from '@/domain/config'
import type { Vector2 } from '@/domain/model'
import type { TerrainSurface } from '@/domain/terrain/terrainSurface'
import type { BankSegment } from './terrainBitmapPrimitives'

const CELL = WORLD_ELEVATION.cellSize
const HALF = 0.5

/** The compiler keeps hill contours on the grid, with land to the right.
 * Test one point on the other side of each cell edge, so a long compacted
 * edge can touch several separate lakes without joining their shores. */
function sharedEdges(surface: TerrainSurface, points: readonly Vector2[]): BankSegment[] {
  const shared: BankSegment[] = []
  for (const [i, a] of points.entries()) {
    const b = points[(i + 1) % points.length]
    if (!b) continue
    const dx = Math.sign(b.x - a.x) * CELL
    const dy = Math.sign(b.y - a.y) * CELL
    const count = Math.hypot(b.x - a.x, b.y - a.y) / CELL
    for (let j = 0; j < count; j++) {
      const x = a.x + j * dx, y = a.y + j * dy
      const neighbor = { x: x + (dx + dy) * HALF, y: y + (dy - dx) * HALF }
      if (surface.materialAt(neighbor) === 'water') {
        shared.push({ start: { x, y }, end: { x: x + dx, y: y + dy } })
      }
    }
  }
  return shared
}

const same = (a: Vector2, b: Vector2) => a.x === b.x && a.y === b.y
const midpoint = (a: Vector2, b: Vector2) => ({ x: (a.x + b.x) * HALF, y: (a.y + b.y) * HALF })

function appendPair(output: BankSegment[], a: Vector2, b: Vector2, joint = midpoint(a, b)): void {
  output.push({ start: a, end: joint }, { start: joint, end: b })
}

/** Only the wet-rock centreline curves. The original hill and water masks
 * still meet at the actual collision boundary under the material. */
function appendJoin(output: BankSegment[], edge: BankSegment, next: BankSegment): void {
  const a = midpoint(edge.start, edge.end)
  const b = midpoint(next.start, next.end)
  if (!same(edge.end, next.start)) {
    appendPair(output, a, edge.end)
    appendPair(output, next.start, b)
    return
  }
  // Subdivide the quadratic at its midpoint, then bisect both halves.
  const left = midpoint(a, edge.end)
  const right = midpoint(edge.end, b)
  const centre = midpoint(left, right)
  appendPair(output, a, centre, midpoint(midpoint(a, left), centre))
  appendPair(output, centre, b, midpoint(centre, midpoint(right, b)))
}

export function cliffShoreSegments(surface: TerrainSurface): readonly BankSegment[] {
  if (!surface.contours.some(contour => contour.kind === 'water')) return []
  const output: BankSegment[] = []
  for (const contour of surface.contours) {
    if (contour.kind !== 'hill') continue
    const edges = sharedEdges(surface, contour.points)
    for (const [i, edge] of edges.entries()) {
      const next = edges[(i + 1) % edges.length]
      if (next) appendJoin(output, edge, next)
    }
  }
  return output
}
