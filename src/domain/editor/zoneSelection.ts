import type { Vector2 } from '@/domain/geometry/vector2'
import { compareZoneCells, isZoneDensity, zoneCellKey, type SceneryZones, type ZoneCell } from '@/domain/track/sceneryZones'

const NEIGHBORS: readonly Vector2[] = [{ x: -1, y: 0 }, { x: 1, y: 0 }, { x: 0, y: -1 }, { x: 0, y: 1 }]

/** Select the four-connected region of the tapped grid cell. Density is not
 * identity: a density adjustment must preserve the region's membership. */
export function connectedZoneAt(zones: SceneryZones, coordinate: Vector2): SceneryZones {
  const index = new Map(zones.map(cell => [zoneCellKey(cell.x, cell.y), cell]))
  const anchorKey = zoneCellKey(coordinate.x, coordinate.y)
  const anchor = index.get(anchorKey)
  if (!anchor) return []
  const connected: ZoneCell[] = [anchor]
  index.delete(anchorKey)
  for (let position = 0; position < connected.length; position += 1) {
    const cell = connected[position]
    if (!cell) break
    for (const neighbor of NEIGHBORS) {
      const key = zoneCellKey(cell.x + neighbor.x, cell.y + neighbor.y)
      const candidate = index.get(key)
      if (!candidate || candidate.kind !== anchor.kind || candidate.seed !== anchor.seed) continue
      connected.push(candidate)
      index.delete(key)
    }
  }
  return connected.sort(compareZoneCells)
}

/** Adjust only selected cells, preserving their identity and untouched cells.
 * Selection references may predate another density edit; use kind and seed to
 * guard against editing a cell that was subsequently repainted. */
export function withZoneDensity(zones: SceneryZones, selection: SceneryZones, density: number): SceneryZones {
  if (!selection.length || !isZoneDensity(density)) return zones
  const selected = new Map(selection.map(cell => [zoneCellKey(cell.x, cell.y), cell]))
  let changed = false
  const adjusted = zones.map(cell => {
    const previous = selected.get(zoneCellKey(cell.x, cell.y))
    if (!previous || previous.kind !== cell.kind || previous.seed !== cell.seed || cell.density === density) return cell
    changed = true
    return { ...cell, density }
  })
  return changed ? adjusted : zones
}
