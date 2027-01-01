import type { ZoneCellIndex } from '@/domain/track/zoneCellIndex'
import { type ZoneCell, ZONE_CELL_SIZE } from '@/domain/track/sceneryZones'
import type { RoomKind } from './roadsideArt'
import type { RoomLandmark } from './landmarks'
import type { ZoneRule } from '../zones/types'

export const PANEL = { width: 768, height: 512 }

// World-space origin and magnification of each scene. The sites below are
// addresses on that same grid, in cells measured from its north-west corner.
export const FLOOR_PLAN = {
  'kids-laundry': { scale: 1.25, x: -448, y: 32, sites: [{ column: 3, row: 10 }, { column: 12, row: 10 }, { column: 22, row: 10 }] },
  'kids-cozy': { scale: 1.5, x: -576, y: 0, sites: [{ column: 6, row: 6 }, { column: 15, row: 8 }, { column: 27, row: 7 }, { column: 7, row: 15 }, { column: 20, row: 16 }, { column: 31, row: 15 }] },
  'kids-bricks': { scale: 1.5, x: -288, y: 0, sites: [{ column: 22, row: 7 }, { column: 31, row: 7 }, { column: 4, row: 15 }, { column: 12, row: 15 }, { column: 22, row: 15 }, { column: 31, row: 15 }] },
  'kids-crafts': { scale: 1.25, x: -448, y: 32, sites: [{ column: 3, row: 10 }, { column: 24, row: 10 }] },
  'kids-toys': { scale: 1.25, x: -544, y: -64, sites: [{ column: 2, row: 14 }, { column: 27, row: 6 }, { column: 8, row: 13 }] },
  'kids-bedtime': { scale: 1, x: 0, y: 96, sites: [] },
  spectators: { scale: 1, x: 0, y: 32, sites: [] },
} as const satisfies Record<RoomKind, { scale: number; x: number; y: number; sites: readonly { column: number; row: number }[] }>

const ROOM_LOT = { gridPeriod: 9, frontage: 'room' } as const
const ROADSIDE_LOT = { gridPeriod: 6, frontage: 'roadside' } as const
const ROADSIDE_SIZE = { minSize: 166, maxSize: 178 }
const SIZES = {
  'wash-station': { minSize: 218, maxSize: 258 },
  'blanket-fort': { minSize: 217, maxSize: 262 },
  'brick-tower': { minSize: 201, maxSize: 224 },
  'art-pad': { minSize: 198, maxSize: 219 },
  'toy-depot': ROADSIDE_SIZE,
  'bed-frame': ROADSIDE_SIZE,
}
const ACCENT_RATE = { 'kids-laundry': .16, 'kids-cozy': .21, 'kids-bricks': 0, 'kids-crafts': .06, 'kids-toys': 0, 'kids-bedtime': .16 }

function wrap(cell: number, span: number): number {
  return (cell % span + span) % span
}

// Keep the space reserved for a building open even if a hand-placed
// prop or a patch of water displaces it. Do not backfill it with toys.
const RESERVED = 5
const EMPTY: readonly ZoneRule[] = []
function siteGrid(
  kind: keyof typeof ACCENT_RATE, buildings: readonly ZoneRule[], accents: readonly ZoneRule[],
) {
  const { scale, sites, x, y } = FLOOR_PLAN[kind]
  const columns = PANEL.width * scale / ZONE_CELL_SIZE
  const rows = PANEL.height * scale / ZONE_CELL_SIZE
  const addresses = new Map<number, readonly ZoneRule[]>()
  const key = (column: number, row: number) => wrap(row, rows) * columns + wrap(column, columns)
  for (const { column, row } of sites) {
    for (let i = -RESERVED; i <= RESERVED; i++) {
      const reach = Math.floor(Math.sqrt(RESERVED * RESERVED - i * i))
      for (let j = -reach; j <= reach; j++) addresses.set(key(column + i, row + j), EMPTY)
    }
    addresses.set(key(column, row), buildings)
  }
  return (cell: ZoneCell) => addresses.get(key(cell.x - x / ZONE_CELL_SIZE, cell.y - y / ZONE_CELL_SIZE)) ?? accents
}

const ROOM_SPAN = 10
function spans(cell: ZoneCell, index: ZoneCellIndex, dx: number, dy: number): boolean {
  let length = 1
  for (const direction of [-1, 1]) {
    for (let i = 1; length < ROOM_SPAN; i++) {
      if (index.kindAt(cell.x + dx * i * direction, cell.y + dy * i * direction) !== cell.kind) break
      length++
    }
  }
  return length >= ROOM_SPAN
}

function isBroad(cell: ZoneCell, index: ZoneCellIndex): boolean {
  return spans(cell, index, 1, 0) && spans(cell, index, 0, 1)
}

// Continuous brush interiors align with the floor plan. Narrow strokes use
// road addresses or an inland grid at the same physical scale.
export function roomLayout(
  kind: keyof typeof ACCENT_RATE, feature: keyof typeof SIZES & RoomLandmark, details: readonly ZoneRule[],
) {
  const building = { feature, ...SIZES[feature], chance: 1 }
  const lot = feature === 'toy-depot' || feature === 'bed-frame' ? ROADSIDE_LOT : ROOM_LOT
  const exterior = [{ ...building, ...lot }, ...details]
  const rate = ACCENT_RATE[kind]
  const accents = rate ? details.map(rule => ({ ...rule, chance: rule.chance * rate })) : []
  const interior = siteGrid(kind, [building], accents)
  return {
    rules: exterior,
    select(cell: ZoneCell, _edge: boolean, index: ZoneCellIndex) {
      return isBroad(cell, index) ? interior(cell) : exterior
    },
  }
}
