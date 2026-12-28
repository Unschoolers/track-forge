import type { Vector2 } from '@/domain/model'
import { compareZoneCells, isZoneCellIndex, MAX_ZONE_CELLS, ZONE_CELL_SIZE, type SceneryZones, type ZoneCell } from '@/domain/track/sceneryZones'

const SCALE = 2
const HALF_CELL = 0.5

type ZoneExpansionPlan =
  | { readonly ok: true; readonly zones: SceneryZones }
  | { readonly ok: false; readonly reason: 'bounds' | 'capacity' }

/** Double each cell around the same pivot as road and terrain, measured at destination cell centers. */
export function planZoneExpansion(zones: SceneryZones, center: Vector2 | undefined): ZoneExpansionPlan {
  if (!center || !zones.length) return { ok: true, zones }
  if (zones.length * SCALE * SCALE > MAX_ZONE_CELLS) return { ok: false, reason: 'capacity' }
  const offsetX = Math.ceil(-center.x / ZONE_CELL_SIZE - HALF_CELL)
  const offsetY = Math.ceil(-center.y / ZONE_CELL_SIZE - HALF_CELL)
  const expanded: ZoneCell[] = []
  for (const cell of zones) {
    const x = cell.x * SCALE + offsetX
    const y = cell.y * SCALE + offsetY
    if (!validBlock(x, y)) return { ok: false, reason: 'bounds' }
    expanded.push({ ...cell, x, y }, { ...cell, x: x + 1, y },
      { ...cell, x, y: y + 1 }, { ...cell, x: x + 1, y: y + 1 })
  }
  return { ok: true, zones: expanded.sort(compareZoneCells) }
}

function validBlock(x: number, y: number): boolean {
  return isZoneCellIndex(x) && isZoneCellIndex(x + 1) && isZoneCellIndex(y) && isZoneCellIndex(y + 1)
}
