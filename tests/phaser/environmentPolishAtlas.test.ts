// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { drawSummitTile, MATERIAL_CELLS, MATERIAL_SIZE, MEADOW_WATER_SIZE, validateMeadowWaterDimensions, validatePolishAtlas } from '@/presentation/environments/environmentPolishAtlas'
import { terrainPattern } from '@/presentation/environments/terrainBitmapPrimitives'
import { waterSurfacePattern } from '@/presentation/environments/waterMaterials'

describe('generated environment materials', () => {
  it('keeps each theme in its own quadrant across all sheets', () => {
    expect(MATERIAL_CELLS).toEqual({ grass: [0, 0], desert: [1, 0], cityscape: [0, 1], 'kids-room': [1, 1] })
  })

  it('excludes the yellow foam border from the concrete summit without resizing the interior', () => {
    const sheet = document.createElement('canvas')
    const drawImage = vi.fn()
    drawSummitTile({ drawImage }, sheet, 'cityscape')
    expect(drawImage.mock.calls).toEqual([
      [sheet, 0, 514, 510, 510, 0, 2, 510, 510],
      [sheet, 0, 514, 510, 2, 0, 0, 510, 2],
      [sheet, 508, 514, 2, 510, 510, 2, 2, 510],
      [sheet, 508, 514, 2, 2, 510, 0, 2, 2],
    ])
  })

  it.each(['water', 'slope', 'summit'] as const)('requires independent 512px %s cells', kind => {
    expect(MATERIAL_SIZE[kind]).toBe(512)
    expect(() => validatePolishAtlas(kind, 1024, 1024)).not.toThrow()
    expect(() => validatePolishAtlas(kind, 512, 512)).toThrow('atlas dimensions')
    expect(() => validatePolishAtlas(kind, 1024, 512)).toThrow('atlas dimensions')
  })

  it.each(['bridge', 'patch'] as const)('keeps the compact %s cells at 256px', kind => {
    expect(MATERIAL_SIZE[kind]).toBe(256)
    expect(() => validatePolishAtlas(kind, 512, 512)).not.toThrow()
    expect(() => validatePolishAtlas(kind, 256, 256)).toThrow('atlas dimensions')
    expect(() => validatePolishAtlas(kind, 512, 256)).toThrow('atlas dimensions')
  })

  it('rejects a replacement Meadow water swatch with the old 256wu repeat span or a non-square extent', () => {
    expect(MEADOW_WATER_SIZE).toBe(1024)
    expect(() => validateMeadowWaterDimensions(MEADOW_WATER_SIZE, MEADOW_WATER_SIZE)).not.toThrow()
    expect(() => validateMeadowWaterDimensions(MATERIAL_SIZE.water, MATERIAL_SIZE.water)).toThrow('Meadow water dimensions')
    expect(() => validateMeadowWaterDimensions(MEADOW_WATER_SIZE, MATERIAL_SIZE.water)).toThrow('Meadow water dimensions')
  })

  it.each([MATERIAL_SIZE.water, MEADOW_WATER_SIZE])('keeps a %ipx water texture world-anchored at two texels per world unit', size => {
    const setTransform = vi.fn()
    const createPattern = vi.fn(() => ({ setTransform }))
    const source = document.createElement('canvas')
    source.width = size
    source.height = size
    waterSurfacePattern({ createPattern }, source)
    expect(createPattern).toHaveBeenCalledExactlyOnceWith(source, 'repeat')
    expect(setTransform).toHaveBeenCalledExactlyOnceWith({ a: .5, d: .5 })
  })

  it('keeps world-space scale fixed for a high-resolution swatch', () => {
    const setTransform = vi.fn()
    const ctx = { createPattern: () => ({ setTransform }) }
    const source = document.createElement('canvas')
    source.width = MATERIAL_SIZE.water
    terrainPattern(ctx, source)
    expect(setTransform).toHaveBeenCalledWith({ a: 0.5, d: 0.5 })
  })
})
