import { describe, expect, it } from 'vitest'
import { CITY_PAVING_WEAR_SIZE, cityPavingWearPixels } from '@/presentation/environments/cityPavingWear'

describe('cityscape diffuse paving wear', () => {
  it('bakes a deterministic restrained warm-gray stain field rather than stark cast shadows', () => {
    const pixels = cityPavingWearPixels()
    const { width, height } = CITY_PAVING_WEAR_SIZE
    expect([width, height]).toEqual([128, 64])
    expect(pixels).toHaveLength(128 * 64 * 4)
    expect(pixels).toEqual(cityPavingWearPixels())
    const alpha = pixels.filter((_, index) => index % 4 === 3)
    expect(Math.min(...alpha)).toBeGreaterThanOrEqual(Math.round(.025 * 255))
    expect(Math.max(...alpha)).toBeLessThanOrEqual(Math.round(.21 * 255))
    expect(new Set(alpha).size).toBeGreaterThan(20)
    expect([...pixels.slice(0, 3)]).toEqual([89, 83, 75])
  })

  it('has matching borders at every tile and periodic seam with smooth local gradients', () => {
    const { width, height } = CITY_PAVING_WEAR_SIZE
    const pixels = cityPavingWearPixels()
    const alpha = (x: number, y: number) => pixels[(y * width + x) * 4 + 3] ?? 0
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const nextX = (x + 1) % width, nextY = (y + 1) % height
        const horizontal = Math.abs(alpha(x, y) - alpha(nextX, y))
        const vertical = Math.abs(alpha(x, y) - alpha(x, nextY))
        expect(horizontal).toBeLessThanOrEqual(6)
        expect(vertical).toBeLessThanOrEqual(6)
        if (nextX % 32 === 0) expect(horizontal).toBe(0)
        if (nextY % 32 === 0) expect(vertical).toBe(0)
      }
    }
  })
})
