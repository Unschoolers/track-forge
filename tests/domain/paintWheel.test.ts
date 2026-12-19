import { describe, expect, it } from 'vitest'
import { CAR_IDS } from '@/domain/carId'
import { addRandomCans, CAR_PALETTE, createPaintInventory, PAINT_RARITIES, paintRarity, type PaintColor } from '@/domain/progression/carPaint'
import { paintWheelSectors, wheelRarity } from '@/domain/progression/paintWheel'

describe('paint wheel', () => {
  it.each(CAR_IDS)('matches every award ticket for featured %s', featured => {
    const tickets = CAR_IDS.length * 100
    let ticket = 0
    const awards = addRandomCans(createPaintInventory(), tickets, () => (ticket++ + .5) / tickets, featured)
    const sectors = paintWheelSectors(featured)
    expect(sectors.map(sector => sector.rarity)).toEqual(PAINT_RARITIES)
    expect(sectors.map(sector => sector.percentage)).toEqual([69.5, 20, 9, 1.5])
    let previousEnd = 0
    for (const sector of sectors) {
      expect(sector.start).toBe(previousEnd)
      expect(sector.end - sector.start).toBeCloseTo(sector.percentage * 360 / 100)
      const count = CAR_IDS.flatMap(car => CAR_PALETTE[car])
        .filter(color => wheelRarity(color) === sector.rarity)
        .reduce((sum, color) => sum + awards[color], 0)
      expect(count / tickets * 100).toBe(sector.percentage)
      previousEnd = sector.end
    }
    expect(previousEnd).toBe(360)
    for (const car of CAR_IDS) {
      for (const color of CAR_PALETTE[car]) expect(wheelRarity(color)).toBe(paintRarity(car, color))
    }
  })

  it('rejects a color without an owning palette', () => {
    expect(() => wheelRarity('factory' as PaintColor)).toThrow()
  })
})
