import { describe, expect, it } from 'vitest'
import { HILL_FIELD_PADDING, HILL_FIELD_STEP, hillFaceOpacity, hillFootShade, hillSurfaceHeight, hillLipOpacity, hillMaterialWeights, hillSlopeChannels, hillStrataOpacity, smoothHillField } from '@/presentation/environments/hillMaterialField'
import { elevationLight } from '@/phaser/rendering/lighting'
import { hillCragField, hillCragSample } from '@/presentation/environments/hillCragField'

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

  it('lights consecutive terraces continuously and keeps contact shade at their feet', () => {
    const foot = { slope: 1, height: 0, coverage: 1, shadow: 0, light: 0 }
    const flat = { ...foot, slope: 0 }
    const half = { ...foot, height: 12 }
    const samples = [[1, foot], [1, half], [1, flat], [2, foot], [2, half], [2, flat]] as const
    const heights = samples.map(([level, weights]) => hillSurfaceHeight(level, weights))
    expect(heights).toEqual([0, 12, 24, 24, 36, 48])
    expect(heights.map(elevationLight)).toEqual([...heights.map(elevationLight)].sort((a, b) => a - b))
    expect(elevationLight(0)).toBe(0)
    expect(elevationLight(24)).toBeGreaterThan(0)
    expect(elevationLight(48)).toBeGreaterThan(elevationLight(24))
    expect(hillFootShade(flat)).toBe(0)
    expect(hillFootShade(foot)).toBeGreaterThan(hillFootShade(half))
    expect(hillFootShade({ ...foot, shadow: 1 })).toBeGreaterThan(hillFootShade(foot))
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

  it('breaks up uniform cliff widths while preserving the footprint and flat top', () => {
    const edge = { coverage: 0.55, slope: 0.2, height: 18, light: 0, shadow: 0 }
    const crags = Array.from({ length: 32 }, (_, index) => hillCragSample(edge, { x: 48, y: 8 * index }, 0, 2))
    const faces = crags.map(sample => sample.face)
    expect(Math.max(...faces) - Math.min(...faces)).toBeGreaterThan(0.25)
    expect(crags.every(sample => sample.coverage <= edge.coverage)).toBe(true)
    const summit = hillCragSample({ ...edge, coverage: 1, slope: 0 }, { x: 48, y: 0 }, 0, 2)
    expect(summit).toMatchObject({ coverage: 1, face: 0, rimLight: 0, footShadow: 0 })
    const outside = hillCragSample({ ...edge, coverage: 0 }, { x: 48, y: 0 }, 0, 2)
    expect(outside).toMatchObject({ coverage: 0, face: 0 })
  })

  it('lights the crag rim toward the sun and shades the opposing foot', () => {
    const rock = { coverage: 0.58, slope: 0.5, height: 16, light: 0, shadow: 0 }
    const point = { x: 120, y: -64 }
    const sun = hillCragSample(rock, point, 1, 2)
    const shade = hillCragSample(rock, point, -1, 2)
    expect(sun.rimLight).toBeGreaterThan(shade.rimLight)
    expect(shade.footShadow).toBeGreaterThan(sun.footShadow)
    expect(shade.face).toBe(sun.face)
  })

  it('keeps crag, rim and contact samples continuous across negative tile coordinates', () => {
    const tile = 64
    const pad = HILL_FIELD_PADDING / HILL_FIELD_STEP
    const size = tile + 2 * pad
    const make = (first: number) => {
      const source = raster(size, size, (x, y) => x + first + y > 72 ? [255, 90, 180, 255] : [0, 0, 0, 0])
      const field = smoothHillField(source, size, size)
      return hillCragField(field, size, { x: (first - tile) * HILL_FIELD_STEP, y: -256 }, 2)
    }
    const west = make(0)
    const east = make(tile)
    for (let y = pad; y < pad + tile; y++) {
      const across = y * size + pad
      expect(west[across + tile]).toEqual(east[across])
    }
  })
})
