import type { Vector2 } from '@/domain/geometry/vector2'
import { type ZoneCell, ZONE_CELL_HALF_SIZE, ZONE_CELL_SIZE } from '@/domain/track/sceneryZones'
import type { ZoneCellIndex } from '@/domain/track/zoneCellIndex'
import { smoothDiffuse } from './groundDiffuseField'
import type { ZoneFeature, ZoneItem } from './zoneItem'
import { isKidsZoneFeature } from './zones/layouts'

const SIDES = [{ x: -1, y: 0 }, { x: 1, y: 0 }, { x: 0, y: -1 }, { x: 0, y: 1 }]
const LOOSE_DETAIL = new Set<ZoneFeature>(['shrub', 'flowers', 'stones', 'hedgerow', 'log', 'hay-bale'])
const TAPERED = new Set<ZoneFeature>(['tree', 'pine', 'birch', 'outcrop', 'boulder', 'mesa', 'palm'])
export const ZONE_FRINGE_REACH = ZONE_CELL_HALF_SIZE
const MIN_SCALE = .74

export interface ZoneBoundary {
  readonly edge: boolean
  readonly shared: readonly Vector2[]
}

const INTERIOR: ZoneBoundary = { edge: false, shared: [] }
const OUTER_EDGE: ZoneBoundary = { edge: true, shared: [] }

export function zoneBoundary(index: ZoneCellIndex, { kind, x, y }: ZoneCell): ZoneBoundary {
  let edge = false
  let shared: Vector2[] | undefined
  for (const side of SIDES) {
    const other = index.kindAt(x + side.x, y + side.y)
    if (other === kind) continue
    edge = true
    if (other === undefined) continue
    shared ??= []
    shared.push(side)
  }
  if (shared) return { edge, shared }
  return edge ? OUTER_EDGE : INTERIOR
}

function nearestFace(item: Vector2, cell: ZoneCell, sides: readonly Vector2[]) {
  const x = item.x - cell.x * ZONE_CELL_SIZE - ZONE_CELL_HALF_SIZE
  const y = item.y - cell.y * ZONE_CELL_SIZE - ZONE_CELL_HALF_SIZE
  let nearest: { side: Vector2; distance: number } | undefined
  for (const side of sides) {
    const distance = ZONE_CELL_HALF_SIZE - x * side.x - y * side.y
    if (!nearest || distance < nearest.distance) nearest = { side, distance }
  }
  return nearest
}

/** Blend small accents where two painted habitats meet. Buildings, water
 * plants and audience arrangements remain tied to their original sites. */
export function featherZoneFringe(item: ZoneItem, cell: ZoneCell, shared: readonly Vector2[]): ZoneItem {
  if (!shared.length || item.kind === 'spectators') return item
  const loose = LOOSE_DETAIL.has(item.feature) || isKidsZoneFeature(item.feature)
  if (!loose && !TAPERED.has(item.feature)) return item
  const nearest = nearestFace(item, cell, shared)
  if (!nearest) return item
  const { side, distance } = nearest
  const weight = smoothDiffuse(1 - distance / ZONE_CELL_SIZE)
  const size = item.size * (1 - weight * (1 - MIN_SCALE) * item.phase)
  const drift = loose ? weight * ZONE_FRINGE_REACH * item.phase : 0
  return { ...item, size, x: item.x + side.x * drift, y: item.y + side.y * drift }
}
