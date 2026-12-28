import { winterShoreWriter } from '@/presentation/environments/winterShore'
import { describe, expect, it } from 'vitest'
import { GROUND_TILE_SIZE } from '@/presentation/environments/groundTexture'
import { waterShallowWriter, waterShoreDistanceField } from '@/presentation/environments/waterMaterials'
import { WATER_SHALLOW_RADIUS } from '@/presentation/environments/terrainBitmapPrimitives'
import { shorelineVariation } from '@/presentation/environments/shorelineMaterials'
import { builtRimWriter, shorelineDetails } from '@/presentation/environments/shorelineDetails'
import { CITY_TERRAIN_ART, DESERT_TERRAIN_ART, KIDS_ROOM_TERRAIN_ART, MEADOW_TERRAIN_ART } from '@/presentation/environments/bitmapTerrainPalette'

describe('bitmap water material field', () => {
  it('shares both interpolation columns at a negative tile seam', () => {
    const shore = [{ start: { x: -255, y: 37 }, end: { x: 162, y: 105 } }]
    const left = waterShoreDistanceField(shore, { x: -1, y: 0 })
    const right = waterShoreDistanceField(shore, { x: 0, y: 0 })
    const size = Math.sqrt(left.length)
    for (let row = 0; row < size; row++) {
      const first = row * size
      expect(left[first + size - 2]).toBe(right[first])
      expect(left[first + size - 1]).toBe(right[first + 1])
    }
  })

  it('uses the nearest shore in a narrow channel and bounds work to the shelf radius', () => {
    const north = { start: { x: -16, y: 71 }, end: { x: GROUND_TILE_SIZE + 16, y: 71 } }
    const south = { start: { x: -16, y: 97 }, end: { x: GROUND_TILE_SIZE + 16, y: 97 } }
    const field = waterShoreDistanceField([north, south], { x: 0, y: 0 })
    const size = Math.sqrt(field.length)
    // The outer interpolation row is centered at world y = -1.
    const at = (worldY: number): number | undefined => field[(worldY + 1) / 2 * size + size / 2]
    expect(at(71)).toBe(0)
    expect(at(77)).toBe(6 ** 2)
    expect(at(83)).toBe(12 ** 2)
    expect(at(91)).toBe(6 ** 2)
    expect(at(97)).toBe(0)
    expect(at(175)).toBe(WATER_SHALLOW_RADIUS ** 2)
  })

  it('varies wetness gradually in world space', () => {
    const values = Array.from({ length: 256 }, (_, x) => shorelineVariation(x - 192, 213))
    expect(Math.max(...values) - Math.min(...values)).toBeGreaterThan(0.6)
    expect(values.every(value => value >= 0 && value <= 1)).toBe(true)
    expect(values.every((value, index) => Math.abs(value - (values[index + 1] ?? value)) < 0.05)).toBe(true)
  })

  it('advances the joint phase along a falling diagonal', () => {
    const tile = { x: 0, y: 0 }
    const segment = { start: { x: 1, y: 29 }, end: { x: 29, y: 1 } }
    const along = waterShoreDistanceField([], tile)
    waterShoreDistanceField([segment], tile, along)
    const size = Math.sqrt(along.length)
    const first = along[15 * size + 1] ?? 0
    const next = along[11 * size + 5] ?? 0
    expect(next - first).toBeCloseTo(8 * Math.SQRT2)
  })

  it.each([MEADOW_TERRAIN_ART.day, DESERT_TERRAIN_ART.day])('grades natural shelves from silt into clear water', palette => {
    const data = new Uint8ClampedArray(16)
    const write = waterShallowWriter(data, palette)
    write(0, 4, 0.5, 0, 4)
    write(4, 12, 0.5, 0, 12)
    write(8, 22, 0.5, 0, 22)
    write(12, WATER_SHALLOW_RADIUS, 0.5, 0, WATER_SHALLOW_RADIUS)

    expect(data[3]).toBeGreaterThan(data[7] ?? 0)
    expect(data[7]).toBeGreaterThan(60)
    expect(data[11]).toBeLessThan(20)
    expect(data[15]).toBe(0)
    expect(data[0]).toBeGreaterThan(data[4] ?? 0)
  })
})

describe('shoreline accents', () => {
  it('shares the same sparse world-space stamps across adjacent tile bakes', () => {
    const shores = Array.from({ length: 8 }, (_, index) => {
      const y = index * 32 + 16
      return { start: { x: -320, y }, end: { x: 320, y } }
    })
    const left = shorelineDetails(shores, { x: -1, y: 0 })
    const right = shorelineDetails(shores, { x: 0, y: 0 })
    const nearSeam = (detail: { x: number }) => Math.abs(detail.x) <= 8
    expect(left.filter(nearSeam).length).toBeGreaterThan(0)
    expect(left.filter(nearSeam)).toEqual(right.filter(nearSeam))
    expect(right).toEqual(shorelineDetails([...shores].reverse(), { x: 0, y: 0 }))
    expect(shorelineDetails(shores, { x: 8, y: 0 })).toEqual([])
  })

  it('keeps vegetation on meadow shores and keeps built rims clear of accents', () => {
    for (const mode of ['day', 'night'] as const) {
      expect(MEADOW_TERRAIN_ART[mode].shoreDetails.reeds).toHaveLength(2)
      expect(DESERT_TERRAIN_ART[mode].shoreDetails).toHaveProperty('stone')
      expect(DESERT_TERRAIN_ART[mode].shoreDetails).not.toHaveProperty('reeds')
      expect(CITY_TERRAIN_ART[mode]).not.toHaveProperty('shoreDetails')
      expect(KIDS_ROOM_TERRAIN_ART[mode]).not.toHaveProperty('shoreDetails')
    }
  })
})

describe('winter waterline', () => {
  function pixel(x: number, y: number, distance: number) {
    const data = new Uint8ClampedArray(4)
    winterShoreWriter(data)(0, distance, shorelineVariation(x, y), x, y)
    return data
  }

  it('leaves deep water open with a broken zone between it and the shore', () => {
    const edge = new Set<number>()
    for (let x = -128; x <= 128; x += 2) {
      expect(pixel(x, 12, 0)[3]).toBeGreaterThan(0)
      expect(pixel(x, 12, WATER_SHALLOW_RADIUS)[3]).toBe(0)
      edge.add(pixel(x, 12, 18)[3] ?? 0)
    }
    expect(edge.has(0)).toBe(true)
    expect(edge.size).toBeGreaterThan(10)
  })
})

describe('built shoreline coping', () => {
  it.each(['cityscape', 'kids-room'] as const)('keeps the %s rim local and gives it recessed joints', environment => {
    const data = new Uint8ClampedArray(4)
    const along = new Float32Array(1)
    const write = builtRimWriter(data, environment, { night: true, snow: false }, along)
    if (!write) throw new Error('Missing built shoreline finish')
    write(0, WATER_SHALLOW_RADIUS, .5)
    expect(data[3]).toBe(0)
    write(0, 0, .5)
    const jointRed = data[0] ?? 0
    along[0] = 8
    write(0, 0, .5)
    expect(data[0]).toBeGreaterThan(jointRed)
    expect(data[3]).toBe(255)
  })

  it('mounts colored coping only to the built themes', () => {
    const data = new Uint8ClampedArray(4)
    const weather = { night: false, snow: false }
    const along = new Float32Array([8])
    expect(builtRimWriter(data, 'grass', weather, along)).toBeUndefined()
    expect(builtRimWriter(data, 'desert', weather, along)).toBeUndefined()
    builtRimWriter(data, 'cityscape', weather, along)?.(0, 3, .5)
    const cityRed = data[0] ?? 0
    builtRimWriter(data, 'kids-room', weather, along)?.(0, 3, .5)
    expect(data[0]).toBeLessThan(cityRed)
  })

  it('keeps a narrow concrete lip above a visibly submerged harbor wall', () => {
    const data = new Uint8ClampedArray(12)
    const along = new Float32Array([8])
    const rim = builtRimWriter(data, 'cityscape', { night: false, snow: false }, along)
    if (!rim) throw new Error('Missing harbor coping')
    rim(0, 9, 0.5)
    expect(data[3]).toBe(0)

    const shallows = waterShallowWriter(data, CITY_TERRAIN_ART.day)
    shallows(4, 9, 0.5, 0, 9)
    shallows(8, 20, 0.5, 0, 20)
    expect(data[7]).toBeGreaterThan(50)
    expect(data[11]).toBeLessThan(5)
  })
})
