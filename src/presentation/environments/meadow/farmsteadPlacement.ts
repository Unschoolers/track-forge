import type { Vector2 } from '@/domain/geometry/vector2'
import { type ZoneCell, ZONE_CELL_SIZE, zoneCellKey } from '@/domain/track/sceneryZones'
import type { ZoneCellIndex } from '@/domain/track/zoneCellIndex'
import type { ZoneItem } from '../zoneItem'
import { rejectZoneCell, type ZoneRejectionSink } from '../zonePlacementReview'

const FARM_BLOCK_CELLS = 7
export const MIN_FARM_DENSITY = 40
// The barn and fence occupy the middle of the artwork. The drive fades out beyond them.
const PADDOCK_REACH = .42
const HALF = .5
const CORNERS = [{ x: -1, y: -1 }, { x: 1, y: -1 }, { x: -1, y: 1 }, { x: 1, y: 1 }]
const BLOCK_MIDDLE = Math.floor(FARM_BLOCK_CELLS * HALF)
const BLOCK_SITES = Array.from({ length: FARM_BLOCK_CELLS * FARM_BLOCK_CELLS }, (_, index) => {
  const x = index % FARM_BLOCK_CELLS, y = Math.floor(index / FARM_BLOCK_CELLS)
  return { x, y, offset: Math.hypot(x - BLOCK_MIDDLE, y - BLOCK_MIDDLE) }
}).sort((a, b) => a.offset - b.offset)

function insidePasture(index: ZoneCellIndex, item: ZoneItem): boolean {
  const reach = item.size * PADDOCK_REACH
  return CORNERS.every(corner => index.kindAt(
    Math.floor((item.x + corner.x * reach) / ZONE_CELL_SIZE),
    Math.floor((item.y + corner.y * reach) / ZONE_CELL_SIZE),
  ) === 'pasture')
}

interface FarmCandidate { readonly item: ZoneItem }
type CandidateAt<T> = (cell: ZoneCell) => T | undefined
type Constrain<T> = (candidate: T) => T | undefined

function findFarm<T extends FarmCandidate>(
  index: ZoneCellIndex, origin: Vector2, candidateAt: CandidateAt<T>, constrain: Constrain<T>, reject?: ZoneRejectionSink,
) {
  for (const { x, y } of BLOCK_SITES) {
    const cell = index.cellAt(zoneCellKey(origin.x + x, origin.y + y))
    if (cell?.kind !== 'pasture') continue
    if (cell.density < MIN_FARM_DENSITY) {
      if (reject) rejectZoneCell(reject, cell, 'farmstead', 'density')
      continue
    }
    const candidate = candidateAt(cell)
    if (!candidate) continue
    if (!insidePasture(index, candidate.item)) {
      const { item } = candidate
      reject?.({ kind: item.kind, feature: item.feature, x: item.x, y: item.y, reason: 'room' })
      continue
    }
    const allowed = constrain(candidate)
    if (allowed) return { cell, candidate: allowed }
  }
}

/** Read a whole pasture block when a window reaches it, then emit at the chosen cell. */
export function farmsteadPlacement<T extends FarmCandidate>(
  index: ZoneCellIndex, candidateAt: CandidateAt<T>, constrain: Constrain<T>, reject?: ZoneRejectionSink,
) {
  const farms = new Map<string, ReturnType<typeof findFarm<T>>>()
  return (cell: ZoneCell): T | undefined => {
    const x = Math.floor(cell.x / FARM_BLOCK_CELLS)
    const y = Math.floor(cell.y / FARM_BLOCK_CELLS)
    const key = zoneCellKey(x, y)
    if (!farms.has(key)) {
      farms.set(key, findFarm(index, { x: x * FARM_BLOCK_CELLS, y: y * FARM_BLOCK_CELLS }, candidateAt, constrain, reject))
    }
    const farm = farms.get(key)
    return farm?.cell === cell ? farm.candidate : undefined
  }
}
