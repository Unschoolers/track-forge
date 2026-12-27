import { describe, expect, it } from 'vitest'
import { WORLD_ELEVATION } from '@/domain/config'
import { compileTerrainSurface } from '@/domain/terrain/terrainSurface'
import { waterEffectPixels, waterGlintsInView, WATER_GLINT_DEPTH } from '@/phaser/rendering/waterGlints'
import { RACE_ATLAS_DEPTHS } from '@/phaser/rendering/raceBitmapAtlas'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'

const bounds = { left: -420, top: -340, right: 420, bottom: 340 }

describe('daytime water reflections and rain rings', () => {
  it('keeps each moving reflection within the water mask around a hole and a narrow channel', () => {
    const cells = []
    for (let row = -10; row <= 10; row++) {
      for (let column = -12; column <= 12; column++) {
        if (Math.abs(column) <= 3 && Math.abs(row) <= 3 && column !== -2) continue
        cells.push({ column, row, kind: 'water' as const })
      }
    }
    const surface = compileTerrainSurface({ cells, cellSize: WORLD_ELEVATION.cellSize }, [])
    const points = waterGlintsInView(surface, bounds)
    expect(points).toHaveLength(12)
    for (const point of points) {
      for (const dx of [-7, 0, 7]) for (const dy of [-7, 0, 7]) {
        expect(surface.materialAt({ x: point.x + dx, y: point.y + dy })).toBe('water')
      }
    }
    expect(waterGlintsInView(surface, { ...bounds, left: -421, right: 419 })).toEqual(expect.arrayContaining(points.slice(0, 4)))
    expect(waterGlintsInView(surface, { ...bounds, left: 1000, right: 2000 })).toHaveLength(0)
  })

  it('preserves the active seeded anchors as the padded window moves and fills vacancies only', () => {
    const surface = { materialAt: () => 'water' as const }
    const first = waterGlintsInView(surface, bounds)
    const shift = { left: 80, top: -340, right: 920, bottom: 340 }
    const retained = first.filter(point => point.x >= shift.left)
    expect(retained.length).toBeGreaterThan(0)
    expect(retained.length).toBeLessThan(first.length)

    const second = waterGlintsInView(surface, shift, first)
    expect(second).toHaveLength(12)
    expect(second.slice(0, retained.length)).toEqual(retained)
    expect(new Set(second.map(point => `${point.x}:${point.y}`)).size).toBe(12)
    expect(waterGlintsInView(surface, shift, second)).toEqual(second)
    const teleport = { left: 1000, top: 500, right: 1800, bottom: 1200 }
    expect(waterGlintsInView(surface, teleport, second)).toEqual(waterGlintsInView(surface, teleport))
  })

  it.each([['wave', 64, 24], ['ring', 48, 48]] as const)(
    'bakes a feathered and deterministic %s with a transparent border', (kind, width, height) => {
      const pixels = waterEffectPixels(kind)
      expect(pixels).toEqual(waterEffectPixels(kind))
      expect(pixels.length).toBe(width * height * 4)
      const alpha = new Set<number>()
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const value = pixels[(y * width + x) * 4 + 3] ?? 0
          if (x === 0 || y === 0 || x === width - 1 || y === height - 1) expect(value).toBe(0)
          alpha.add(value)
        }
      }
      expect(alpha.size).toBeGreaterThan(40)
      expect(Math.max(...alpha)).toBeGreaterThan(160)
    },
  )

  it('draws between the water and the lowest road layer, including at an overpass', () => {
    const [road, terrain, ramp, deck] = RACE_ATLAS_DEPTHS
    expect(WATER_GLINT_DEPTH).toBeGreaterThan(terrain)
    expect(WATER_GLINT_DEPTH).toBeLessThan(Math.min(road, ramp, deck, WORLD_RENDER_DEPTH.structureUnderlay))
  })
})
