import { describe, expect, it } from 'vitest'
import { WORLD_ELEVATION } from '@/domain/config'
import { compileTerrainSurface } from '@/domain/terrain/terrainSurface'
import { waterGlintsInView, WATER_GLINT_DEPTH } from '@/phaser/rendering/waterGlints'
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

  it('draws between the water and the lowest road layer, including at an overpass', () => {
    const [road, terrain, ramp, deck] = RACE_ATLAS_DEPTHS
    expect(WATER_GLINT_DEPTH).toBeGreaterThan(terrain)
    expect(WATER_GLINT_DEPTH).toBeLessThan(Math.min(road, ramp, deck, WORLD_RENDER_DEPTH.structureUnderlay))
  })
})
