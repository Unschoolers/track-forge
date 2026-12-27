import { describe, expect, it } from 'vitest'
import { HILL_FIELD_PADDING, HILL_FIELD_STEP, hillFaceOpacity, hillLipOpacity, hillMaterialWeights, hillSlopeChannels, hillStrataOpacity, smoothHillField } from '@/presentation/environments/hillMaterialField'

function raster(width: number, height: number, pixel: (x: number, y: number) => readonly number[]): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set(pixel(x, y), (y * width + x) * 4)
  }
  return data
}

describe('continuous mountain material field', () => {
  it('turns a hard slope and lighting step into a gradual transition', () => {
    const width = 40
    const source = raster(width, 1, x => x < 20 ? [...hillSlopeChannels(1, 12, 1), 255] : [0, 0, 0, 255])
    const result = smoothHillField(source, width, 1)
    const at = (x: number) => hillMaterialWeights(result, x * 4)
    expect(at(0).slope).toBe(1)
    expect(at(39).slope).toBe(0)
    expect(at(17).slope).toBeGreaterThan(at(19).slope)
    expect(at(19).slope).toBeGreaterThan(at(21).slope)
    expect(at(21).slope).toBeGreaterThan(0)
    expect(at(19).light).toBe(at(19).slope)
    expect(at(19).height).toBeCloseTo(12, 0)
    expect(at(19).coverage).toBe(1)
  })

  it('feathers the foot without introducing color from transparent ground', () => {
    const data = raster(40, 1, x => x < 20 ? [0, 255, 0, 0] : [255, 0, 0, 255])
    const result = smoothHillField(data, 40, 1)
    const at = (x: number) => hillMaterialWeights(result, x * 4)
    expect(at(0).coverage).toBe(0)
    expect(at(20).coverage).toBeGreaterThan(0)
    expect(at(20).coverage).toBeLessThan(at(24).coverage)
    expect(at(39).coverage).toBe(1)
    expect(at(20).light).toBe(0)
    expect(at(20).slope).toBe(1)
  })

  it('produces the same samples across separately baked padded tiles', () => {
    const tile = 64
    const pad = HILL_FIELD_PADDING / HILL_FIELD_STEP
    const size = tile + 2 * pad
    const pixel = (x: number, y: number) => x + y < 100 ? [255, 0, 220, 255] : [0, 0, 0, 255]
    const left = smoothHillField(raster(size, size, (x, y) => pixel(x - pad, y - pad)), size, size)
    const right = smoothHillField(raster(size, size, (x, y) => pixel(x + tile - pad, y - pad)), size, size)
    const bottom = smoothHillField(raster(size, size, (x, y) => pixel(x - pad, y + tile - pad)), size, size)
    // Compare the overlapping world samples on both sides of the tile seam.
    for (let y = pad; y < pad + tile; y++) {
      for (let dx = -1; dx <= 1; dx++) {
        const a = (y * size + pad + tile + dx) * 4
        const b = (y * size + pad + dx) * 4
        expect(left.slice(a, a + 4)).toEqual(right.slice(b, b + 4))
        const c = ((pad + tile + dx) * size + y) * 4
        const d = ((pad + dx) * size + y) * 4
        expect(left.slice(c, c + 4)).toEqual(bottom.slice(d, d + 4))
      }
    }
  })

  it('uses a local elevation band in each level regardless of the direction of sunlight', () => {
    const sample = (level: number, height: number, shade: number) => {
      return hillMaterialWeights(new Uint8ClampedArray([...hillSlopeChannels(level, height, shade), 255]), 0)
    }
    const stratum = { color: [130, 60, 30], strength: 0.6, bands: [6, 16], halfWidth: 3 } as const
    const sunlit = sample(1, 6, 0.75)
    const shaded = sample(2, 30, -0.75)
    expect(sunlit.light).toBeGreaterThan(0.7)
    expect(shaded.shadow).toBeGreaterThan(0.7)
    expect(sunlit.height).toBe(shaded.height)
    expect(hillStrataOpacity(stratum, sunlit.height, sunlit.slope)).toBeGreaterThan(0.5)
    expect(hillStrataOpacity(stratum, sample(2, 34, 0).height, 1)).toBe(0)
    expect(hillStrataOpacity(stratum, 6, 0)).toBe(0)
  })

  it('exposes the textured face on sharp rises without covering flat summits', () => {
    expect(hillFaceOpacity(0, 1)).toBe(0)
    expect(hillFaceOpacity(0, 0.5)).toBe(1)
    expect(hillFaceOpacity(1, 1)).toBe(1)
    expect(hillFaceOpacity(0.65, 1)).toBeGreaterThan(hillFaceOpacity(0.2, 1))
  })

  it('softens the upper material rim into both the slope foot and the opaque summit', () => {
    expect(hillLipOpacity(0)).toBe(0)
    expect(hillLipOpacity(0.6)).toBeGreaterThan(hillLipOpacity(0.4))
    expect(hillLipOpacity(0.6)).toBeGreaterThan(hillLipOpacity(0.8))
    expect(hillLipOpacity(1)).toBe(0)
  })
})
