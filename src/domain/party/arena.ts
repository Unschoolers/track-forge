import { clamp } from '@/domain/geometry/math'
import { asTrackId, type Track, type TrackPoint, type Vector2 } from '@/domain/model'
import { replayRandom } from '@/domain/race/replayContract'
import { NEARBY_START_GRID_SIZE, randomGridPositions } from '@/domain/race/startGrid'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { ZONE_CELL_SIZE } from '@/domain/track/sceneryZones'
import type { ZoneWorldBounds } from '@/domain/track/zoneCellIndex'
import { arenaAppearance } from './arenaAppearance'

export type ArenaBounds = ZoneWorldBounds
export interface PartyArena extends PartyLayout {
  readonly track: Track
}

export interface PartyLayout {
  readonly spawns: readonly (Vector2 & { readonly angle: number })[]
  /** All edges describe permitted car-center positions in world units. */
  readonly bounds: ArenaBounds
  readonly islands: readonly ArenaBounds[]
}

// Half extents in zone cells. Every site keeps an open apron around a small
// solid core. Extra guests grow the arena only when a new round is prepared.
const MIN_PLAYERS = 2
const LAYOUTS = [
  { wide: 21, tall: 16, sites: 2, columns: 2, rows: 1 },
  { wide: 22, tall: 19, sites: 2, columns: 2, rows: 1 },
  { wide: 23, tall: 20, sites: 3, columns: 2, rows: 2 },
  { wide: 24, tall: 22, sites: 4, columns: 2, rows: 2 },
  { wide: 26, tall: 23, sites: 4, columns: 2, rows: 2 },
  { wide: 29, tall: 24, sites: 5, columns: 3, rows: 2 },
  { wide: 33, tall: 27, sites: 6, columns: 3, rows: 2 },
] as const
type Layout = typeof LAYOUTS[number]
const HALF = .5
const CORE = { minimum: 2, variation: 2, offset: 2 }
const PERIMETER_CELLS = 3
const LANE_INSET = PERIMETER_CELLS * ZONE_CELL_SIZE
const CORNER_CUT = LANE_INSET

function rectangle(x: number, y: number, w: number, h: number): ArenaBounds {
  return { left: x - w, right: x + w, top: y - h, bottom: y + h }
}

function placeIslands(layout: Layout, swap: boolean, random: () => number): ArenaBounds[] {
  const { columns, rows, wide, tall, sites } = layout
  const span = () => (CORE.minimum + Math.floor(random() * CORE.variation)) * ZONE_CELL_SIZE
  const axis = (index: number, count: number, extent: number) => {
    const center = ((index + HALF) / count / HALF - 1) * extent
    const offset = Math.round((random() - HALF) * CORE.offset / HALF)
    return (Math.round(center) + offset) * ZONE_CELL_SIZE
  }
  return randomGridPositions(columns * rows, random).slice(0, sites).map(index => {
    const x = axis(index % columns, columns, wide)
    const y = axis(Math.floor(index / columns), rows, tall)
    return swap ? rectangle(y, x, span(), span()) : rectangle(x, y, span(), span())
  })
}

// The outer street connects every spawn. Its closure and midpoint preserve
// standard track validation and rendering, independent of party scoring.
function perimeter({ right, bottom }: ArenaBounds): TrackPoint[] {
  const x = right - LANE_INSET
  const y = bottom - LANE_INSET
  const a = x - CORNER_CUT
  const b = y - CORNER_CUT
  const corners: [number, number][] = [
    [0, -y], [a, -y], [x, -b], [x, 0], [x, b], [a, y], [0, y],
    [-a, y], [-x, b], [-x, 0], [-x, -b], [-a, -y], [0, -y],
  ]
  return corners.map(([px, py], index) => ({
    x: px, y: py, id: `point-${index}`, surface: 'street', curve: 'corner', tension: HALF, structure: 'surface',
  }))
}

function startingPads({ right, bottom }: ArenaBounds, players: number) {
  const x = right - LANE_INSET
  const y = bottom - LANE_INSET
  const a = x - CORNER_CUT * HALF
  const b = y - CORNER_CUT * HALF
  const pads = [
    { x: 0, y: -y }, { x: a, y: -b }, { x, y: 0 }, { x: a, y: b },
    { x: 0, y }, { x: -a, y: b }, { x: -x, y: 0 }, { x: -a, y: -b },
  ]
  return Array.from({ length: players }, (_, index) => {
    const pad = pads[Math.floor(index * pads.length / players)]
    if (!pad) throw new Error('Missing party spawn.')
    return { ...pad, angle: Math.atan2(-pad.y, -pad.x) }
  })
}

function layoutFor(players: number, random: () => number): PartyLayout {
  const layout = LAYOUTS[players - MIN_PLAYERS]
  if (!layout || !Number.isInteger(players) || players > NEARBY_START_GRID_SIZE) throw new RangeError('Invalid party size.')
  const swap = random() < HALF
  const x = (swap ? layout.tall : layout.wide) * ZONE_CELL_SIZE
  const y = (swap ? layout.wide : layout.tall) * ZONE_CELL_SIZE
  const bounds = rectangle(0, 0, x, y)
  const islands = placeIslands(layout, swap, random)
  return { bounds, islands, spawns: startingPads(bounds, players) }
}

/** Recreate only the inexpensive playfield geometry when the course already exists. */
export function partyLayout(seed: number, players: number): PartyLayout {
  return layoutFor(players, replayRandom(seed).next)
}

export function createPartyArena(seed: number, players: number): PartyArena {
  const random = replayRandom(seed).next
  const layout = layoutFor(players, random)
  const track: Track = {
    id: asTrackId(`party-${seed}-${players}`), name: 'Party arena', version: 8,
    points: perimeter(layout.bounds), routeKind: 'circuit', start: { ratio: 0, reversed: false },
    recoveryCheckpoints: [HALF], autoCheckpoints: false, lighting: 'day',
    trees: [], terrain: EMPTY_TERRAIN, scenery: [], createdAt: 0, updatedAt: 0,
    ...arenaAppearance(layout.islands, players === MIN_PLAYERS, random),
  }
  return { track, ...layout }
}

function inside(value: number, low: number, high: number): boolean {
  return value > low && value < high
}

export function isArenaPosition({ bounds, islands }: PartyLayout, { x, y }: Vector2): boolean {
  if (!(x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom)) return false
  return !islands.some(lot => inside(x, lot.left, lot.right) && inside(y, lot.top, lot.bottom))
}

// Sweep each axis separately, retaining tangential motion along a wall.
// Walls are inclusive so a stopped car can immediately turn or reverse away.
function slide(previous: number, target: number, low: number, high: number): number {
  if (previous <= low && target > low) return low
  if (previous >= high && target < high) return high
  return target
}

export function constrainArenaPosition({ bounds, islands }: PartyLayout, previous: Vector2, next: Vector2): Vector2 {
  let x = clamp(next.x, bounds.left, bounds.right)
  let y = clamp(next.y, bounds.top, bounds.bottom)
  for (const lot of islands) {
    if (inside(previous.y, lot.top, lot.bottom)) x = slide(previous.x, x, lot.left, lot.right)
  }
  for (const lot of islands) {
    if (inside(x, lot.left, lot.right)) y = slide(previous.y, y, lot.top, lot.bottom)
  }
  return x === next.x && y === next.y ? next : { x, y }
}
