import { CAR_IDS, type CarId } from '../carId.js'
import { CAR_PALETTE, PAINT_RARITIES, paintDropRate, paintOwner, paintRarity, type PaintColor } from './carPaint.js'

const FULL_TURN = 360
const PERCENT = 100

export interface PaintWheelSector {
  readonly rarity: typeof PAINT_RARITIES[number]
  readonly start: number
  readonly end: number
  readonly percentage: number
}

/** The car is drawn uniformly before its conditional paint rarity. */
export function paintWheelSectors(featured: CarId): readonly PaintWheelSector[] {
  let total = 0
  return PAINT_RARITIES.map((rarity, index) => {
    const percentage = CAR_IDS.reduce((sum, car) => {
      const color = CAR_PALETTE[car][index]
      const rate = color === undefined ? undefined : paintDropRate(car, color, featured)
      if (rate === undefined) throw new Error('Missing paint wheel odds')
      return sum + rate / CAR_IDS.length
    }, 0)
    const start = total * FULL_TURN / PERCENT
    total += percentage
    return { rarity, start, end: total * FULL_TURN / PERCENT, percentage }
  })
}

/** Resolve an awarded color using its owning palette. */
export function wheelRarity(color: PaintColor): typeof PAINT_RARITIES[number] {
  const rarity = paintRarity(paintOwner(color), color)
  if (rarity === undefined) throw new Error('Paint color has no wheel rarity')
  return rarity
}
