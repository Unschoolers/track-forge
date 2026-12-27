import { describe, expect, it } from 'vitest'
import { GROUND_DIFFUSE_FIELD_SIZE } from '@/presentation/environments/groundDiffuseField'
import { meadowGroundTonePixels } from '@/presentation/environments/meadowGroundTone'

describe('meadow ground diffuse color', () => {
  it('bakes a deterministic mixed moss and dry vegetation palette without obscuring texture', () => {
    const pixels = meadowGroundTonePixels()
    const { width, height } = GROUND_DIFFUSE_FIELD_SIZE
    expect(pixels).toHaveLength(width * height * 4)
    expect(pixels).toEqual(meadowGroundTonePixels())
    const red = pixels.filter((_, index) => index % 4 === 0)
    const green = pixels.filter((_, index) => index % 4 === 1)
    const alpha = pixels.filter((_, index) => index % 4 === 3)
    expect(Math.max(...alpha)).toBeLessThanOrEqual(Math.round(.50 * 255))
    expect(Math.min(...alpha)).toBeGreaterThanOrEqual(Math.round(.28 * 255))
    expect(Math.max(...red) - Math.min(...red)).toBeGreaterThan(80)
    expect(Math.max(...green) - Math.min(...green)).toBeGreaterThan(50)
    expect(new Set(alpha).size).toBeGreaterThan(40)
  })

  it('joins all four channels smoothly between cached frames, including the repeating outer edges', () => {
    const { width, height } = GROUND_DIFFUSE_FIELD_SIZE
    const data = meadowGroundTonePixels()
    const pixel = (x: number, y: number) => data.subarray((y * width + x) * 4, (y * width + x + 1) * 4)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const nx = (x + 1) % width, ny = (y + 1) % height
        const current = pixel(x, y)
        const right = pixel(nx, y)
        const below = pixel(x, ny)
        if (nx % 32 === 0) expect(current).toEqual(right)
        if (ny % 32 === 0) expect(current).toEqual(below)
        for (let channel = 0; channel < 4; channel++) {
          expect(Math.abs((current[channel] ?? 0) - (right[channel] ?? 0))).toBeLessThanOrEqual(22)
          expect(Math.abs((current[channel] ?? 0) - (below[channel] ?? 0))).toBeLessThanOrEqual(22)
        }
      }
    }
  })
})
