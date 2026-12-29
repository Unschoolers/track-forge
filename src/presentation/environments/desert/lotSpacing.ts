import type { ZoneItem } from '../zoneItem'

type Lot = Pick<ZoneItem, 'x' | 'y' | 'angle' | 'size'>
const HALF = .5

/** Test both axes of one roof in its own coordinate system. A square
 * projects the same half-width onto each perpendicular axis. */
function separated(a: Lot, b: Lot, projection: number): boolean {
  const dx = b.x - a.x, dy = b.y - a.y
  const c = Math.cos(a.angle), s = Math.sin(a.angle)
  const reach = HALF * (a.size + b.size * projection)
  return Math.abs(dx * c + dy * s) >= reach || Math.abs(dy * c - dx * s) >= reach
}

/** Near a curve, the centers can clear one another while the corners cross. */
export function lotsOverlap(a: Lot, b: Lot): boolean {
  const turn = b.angle - a.angle
  const projection = Math.abs(Math.cos(turn)) + Math.abs(Math.sin(turn))
  return !separated(a, b, projection) && !separated(b, a, projection)
}
