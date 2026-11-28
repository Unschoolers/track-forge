import { describe, expect, it } from 'vitest'
import { EMPTY_TERRAIN, paintTerrain } from '@/domain/terrain/terrainField'
import type { TerrainCell, TerrainMap } from '@/domain/model'
import { compileTerrainSurface } from '@/domain/terrain/terrainSurface'
import { buildTerrainPresentation, TERRAIN_PRESENTATION_LIMITS } from '@/phaser/rendering/terrainMesh'

describe('terrain meshes with multiple large components', () => {
  it('builds the presentation when a large second hill follows a small hill', () => {
    const cells = []
    for (let row = 0; row < 5; row++) {
      for (let column = 0; column < 5; column++) cells.push({ column, row })
    }
    for (let row = 0; row < 100; row++) {
      for (let column = 10; column < 209; column++) cells.push({ column, row })
    }
    const surface = compileTerrainSurface(paintTerrain(EMPTY_TERRAIN, cells, 'hill'), [])

    const primitives = buildTerrainPresentation(surface)

    expect(primitives.some(primitive => primitive.kind === 'hill-slope')).toBe(true)
    expect(primitives.some(primitive => primitive.kind === 'hill-plateau')).toBe(true)
  })

  it('builds a second hill with more slope facets than a function call can hold', () => {
    const cells: TerrainCell[] = []
    for (let row = 0; row < 5; row++) {
      for (let column = 0; column < 5; column++) cells.push({ column, row, kind: 'hill' })
    }
    // A connected one-cell-wide switchback keeps nearly all samples on slopes.
    for (let row = 0; row < 199; row += 2) {
      for (let column = 10; column < 205; column++) cells.push({ column, row, kind: 'hill' })
      if (row < 198) cells.push({ column: row % 4 === 0 ? 204 : 10, row: row + 1, kind: 'hill' })
    }
    const surface = compileTerrainSurface({ cellSize: 32, cells }, [])
    const primitives = buildTerrainPresentation(surface)
    const facets = primitives.reduce((total, primitive) =>
      total + (primitive.kind === 'hill-slope' ? primitive.facets.length : 0), 0)

    expect(facets).toBeGreaterThan(125_000)
  })

  it('keeps a maximum-size alternating level-one and level-two field within budget', () => {
    const cells: TerrainCell[] = []
    for (let row = 0; row < 100; row++) {
      for (let column = 0; column < 200; column++) {
        const cell = { column, row, kind: 'hill' as const }
        cells.push((column + row) % 2 === 0 ? { ...cell, level: 2 } : cell)
      }
    }
    const terrain: TerrainMap = { cellSize: 32, cells }
    const surface = compileTerrainSurface(terrain, [])

    const primitives = buildTerrainPresentation(surface)
    const levelTwoSlopes = primitives.filter(primitive => primitive.kind === 'hill-slope' && primitive.height === 48)

    expect(levelTwoSlopes.length).toBeGreaterThan(0)
    expect(primitives.length).toBeLessThanOrEqual(TERRAIN_PRESENTATION_LIMITS.maximumChunks)
  })
})
