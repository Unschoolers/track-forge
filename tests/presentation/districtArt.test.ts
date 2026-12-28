import { describe, expect, it, vi } from 'vitest'
import { drawDistrict } from '@/presentation/environments/districtArt'
import { lightDistrictWindows } from '@/presentation/environments/districtSheet'
import { createArtCanvas } from '@/presentation/environments/meadowBitmapArt'
import { districtSheet } from '@/presentation/environments/sceneryBitmapArt'

const { daySheet, nightSheet, draw } = vi.hoisted(() => ({ daySheet: {}, nightSheet: {}, draw: vi.fn() }))
vi.mock('@/presentation/environments/sceneryBitmapArt', () => ({
  SCENERY_SPRITE_SIZE: 256, districtSheet: (night: boolean) => night ? nightSheet : daySheet,
}))
vi.mock('@/presentation/environments/meadowBitmapArt', () => ({
  createArtCanvas: () => ({ context: { drawImage: draw } }),
}))
vi.mock('@/presentation/environments/zoneArtMaterials', () => ({ softArtShadow: vi.fn() }))

describe('Cityscape building sheets', () => {
  it.each([false, true])('samples the correct 16 cells in the night=%s sheet and fits the stamp', night => {
    const { context } = createArtCanvas(288)
    draw.mockClear()
    for (const feature of ['old-town-block', 'downtown-block', 'freight-block'] as const) {
      const count = feature === 'old-town-block' ? 8 : 4
      for (let style = 0; style < count; style++) drawDistrict(context, feature, style, night)
      expect(() => drawDistrict(context, feature, count, night)).toThrow('Unknown district building')
    }
    expect(draw).toHaveBeenCalledTimes(16)
    for (const [index, args] of draw.mock.calls.entries()) {
      expect(args.slice(0, 5)).toEqual([districtSheet(night), index % 4 * 256, Math.floor(index / 4) * 256, 256, 256])
      const [, , , , , x, y, width, height] = args
      expect(x + width / 2).toBe(0)
      expect(y).toBeGreaterThan(-75)
      expect(y + height).toBeLessThanOrEqual(33)
    }
  })

  it('keeps amber windows bright while cooling clay, stone and metal without changing coverage', () => {
    const pixels = new Uint8ClampedArray([240, 179, 56, 255, 203, 87, 54, 202, 236, 222, 207, 252, 35, 110, 154, 255, 210, 145, 32, 0])
    lightDistrictWindows(pixels)
    expect(pixels[0]).toBeGreaterThan(230)
    expect(pixels[1]).toBeGreaterThan(165)
    expect(pixels[4]).toBeLessThan(100)
    expect(pixels[8]).toBeLessThan(100)
    expect(pixels[14]).toBeGreaterThan(pixels[12] ?? 0)
    expect([...pixels.filter((_, i) => i % 4 === 3)]).toEqual([255, 202, 252, 255, 0])
    expect([...pixels.slice(-4)]).toEqual([210, 145, 32, 0])
  })
})
