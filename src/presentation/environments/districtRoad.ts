import type { Vector2 } from '@/domain/model'
import { type SceneryZones, ZONE_CELL_SIZE } from '@/domain/track/sceneryZones'
import { zoneCellIndex } from '@/domain/track/zoneCellIndex'
import { smoothMaterialWeight } from './roadSurfaceBlend'

export interface DistrictMix {
  readonly stone: number
  readonly commercial: number
  readonly docks: number
}

// Reach the first row of lots (125 units away) even if a brush stops at
// the sidewalk. A tiny isolated speck should not recolor a whole corner.
const REACH = 176
const HALF = .5
const FULL = 3
const DAY = { stone: 0x645952, commercial: 0x384955, docks: 0x504b46 }
const NIGHT = { stone: 0x383643, commercial: 0x213344, docks: 0x302e34 }
const RED = 16
const GREEN = 8
const MASK = 255

export function districtRoadStyles(zones: SceneryZones | undefined) {
  if (!zones?.length) return
  const index = zoneCellIndex(zones)
  return ({ x, y }: Vector2): DistrictMix | undefined => {
    const cells = index.inBounds({ left: x - REACH, right: x + REACH, top: y - REACH, bottom: y + REACH })
    let stone = 0, commercial = 0, docks = 0
    for (const cell of cells) {
      const dx = (cell.x + HALF) * ZONE_CELL_SIZE - x
      const dy = (cell.y + HALF) * ZONE_CELL_SIZE - y
      const weight = Math.max(0, 1 - (dx * dx + dy * dy) / (REACH * REACH))
      if (cell.kind === 'city-old-town') stone += weight * weight
      if (cell.kind === 'city-downtown') commercial += weight * weight
      if (cell.kind === 'city-industrial') docks += weight * weight
    }
    const total = stone + commercial + docks
    if (!total) return
    const scale = smoothMaterialWeight(Math.min(1, total / FULL)) / total
    return { stone: stone * scale, commercial: commercial * scale, docks: docks * scale }
  }
}

export function districtRoadColor(base: number, mix: DistrictMix | undefined, night: boolean): number {
  if (!mix) return base
  const palette = night ? NIGHT : DAY
  function channel(shift: number, weights: DistrictMix): number {
    const part = (color: number) => (color >> shift) & MASK
    const value = part(base)
    return Math.round(value + (part(palette.stone) - value) * weights.stone +
      (part(palette.commercial) - value) * weights.commercial + (part(palette.docks) - value) * weights.docks)
  }
  return (channel(RED, mix) << RED) | (channel(GREEN, mix) << GREEN) | channel(0, mix)
}
