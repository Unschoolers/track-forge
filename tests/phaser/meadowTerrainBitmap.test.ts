import { describe, expect, it } from 'vitest'
import { splitBankSegment, WATER_BANK_RADIUS, WATER_SHALLOW_RADIUS, indexBitmapItems, terrainBitmapIndex } from '@/presentation/environments/meadowBitmapTiles'
import { GROUND_TILE_SIZE } from '@/presentation/environments/groundTexture'
import { EMPTY_TERRAIN, paintTerrain } from '@/domain/terrain/terrainField'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { WORLD_ELEVATION } from '@/domain/config'
import { buildTerrainComponents, mapTerrainComponent, tileTerrainComponent, type TerrainTriangle } from '@/phaser/rendering/terrainTopology'
import { projectSunShadow } from '@/phaser/rendering/lighting'

describe('Meadow shoreline materials', () => {
  it('preserves long authored shore boundaries without oversized bitmap primitives', () => {
    const start = { x: -9000, y: 120 }
    const end = { x: 9000, y: 120 }
    const segments = splitBankSegment(start, end)
    expect(segments[0]?.start).toEqual(start)
    expect(segments.at(-1)?.end).toEqual(end)
    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i]
      if (!segment) throw new Error('Missing bank segment')
      expect(Math.hypot(segment.end.x - segment.start.x, segment.end.y - segment.start.y)).toBeLessThanOrEqual(GROUND_TILE_SIZE + 1e-8)
      if (i > 0) expect(segment.start).toEqual(segments[i - 1]?.end)
    }
    const indexed = indexBitmapItems(segments, segment => [segment.start, segment.end], WATER_SHALLOW_RADIUS + 2)
    expect(indexed.size).toBeGreaterThan(64)
  })

  it('indexes a rounded continuous hill mask and keeps water-only tiles independent', () => {
    const terrain = paintTerrain(EMPTY_TERRAIN, [
      { column: 0, row: 0 }, { column: 1, row: 0 }, { column: 0, row: 1 },
    ], 'hill')
    const geometry = buildTrackGeometry({
      routeKind: 'point-to-point',
      points: [{ x: 0, y: 320, surface: 'street' }, { x: 240, y: 320, surface: 'street' }],
      terrain,
    })
    const items = terrainBitmapIndex(geometry, false, 'hill').get('0:0') ?? []
    const mask = items.filter(item => item.kind === 'hill-mask')
    expect(mask.length).toBeGreaterThan(0)
    expect(mask.some(item => item.triangle.some(point => point.x % 32 !== 0 && point.y % 32 === 0))).toBe(true)
    expect(items.some(item => item.kind === 'hill-bank' &&
      item.segment.start.x !== item.segment.end.x &&
      item.segment.start.y !== item.segment.end.y)).toBe(true)
    expect(items.some(item => item.kind === 'slope')).toBe(true)
    expect(terrainBitmapIndex(geometry, false, 'water').size).toBe(0)
  })

  it('preserves the rounded concave union mask and shadow for level-one hills', () => {
    const cells = []
    for (let row = 0; row < 5; row++) {
      for (let column = 0; column < 5; column++) {
        if (column < 2 || row < 2) cells.push({ column, row })
      }
    }
    const terrain = paintTerrain(EMPTY_TERRAIN, cells, 'hill')
    const geometry = buildTrackGeometry({
      routeKind: 'point-to-point',
      points: [{ x: 0, y: 320, surface: 'street' }, { x: 240, y: 320, surface: 'street' }],
      terrain,
    })
    const surface = geometry.path.terrainSurface
    const visualContours = surface.visualContours ?? surface.contours
    const components = buildTerrainComponents(visualContours, 'hill')
    const indexed = [...terrainBitmapIndex(geometry, true, 'hill').values()].flat()
    const serialize = (triangles: readonly TerrainTriangle[]) =>
      new Set(triangles.map(triangle => JSON.stringify(triangle)))
    const actualMask = serialize(indexed.flatMap(item => item.kind === 'hill-mask' && item.level === 1 ? [item.triangle] : []))
    const expectedMask = serialize(components.flatMap(component => tileTerrainComponent(component, GROUND_TILE_SIZE)))
    const expectedShadow = serialize(components.flatMap(component => {
      const projected = mapTerrainComponent(component, point => projectSunShadow(point, WORLD_ELEVATION.levelHeight))
      return tileTerrainComponent(projected, GROUND_TILE_SIZE)
    }))
    const actualShadow = serialize(indexed.flatMap(item => item.kind === 'hill-shadow' ? [item.triangle] : []))

    expect(visualContours).not.toEqual(surface.contours)
    expect(actualMask).toEqual(expectedMask)
    expect(actualShadow).toEqual(expectedShadow)
  })

  it('projects the upper terrace separately onto lower terrain and ground, including holes', () => {
    const within = (x: number, y: number, min: number, max: number) =>
      x >= min && x <= max && y >= min && y <= max
    const lower = []
    const upper = []
    for (let row = 0; row < 12; row++) {
      for (let column = 0; column < 12; column++) {
        lower.push({ column, row })
        if (within(column, row, 2, 9) && !within(column, row, 5, 6)) {
          upper.push({ column, row })
        }
      }
    }
    const terrain = paintTerrain(paintTerrain(EMPTY_TERRAIN, lower, 'hill'), upper, 'hill2')
    const geometry = buildTrackGeometry({
      routeKind: 'point-to-point',
      points: [{ x: 0, y: -320, surface: 'street' }, { x: 240, y: -320, surface: 'street' }],
      terrain,
    })
    const surface = geometry.path.terrainSurface
    const components = buildTerrainComponents(surface.visualLevelTwoContours ?? [], 'hill')
    const indexed = [...terrainBitmapIndex(geometry, true, 'hill').values()].flat()
    const serialize = (triangles: readonly TerrainTriangle[]) =>
      new Set(triangles.map(triangle => JSON.stringify(triangle)))
    const projected = (height: number) => serialize(components.flatMap(component =>
      tileTerrainComponent(mapTerrainComponent(component, point => projectSunShadow(point, height)), GROUND_TILE_SIZE)))
    const actual = (kind: string) => serialize(indexed.flatMap(item =>
      item.kind === kind && 'triangle' in item ? [item.triangle] : []))

    expect(components[0]?.holes).toHaveLength(1)
    expect(actual('hill-upper-shadow')).toEqual(projected(WORLD_ELEVATION.levelHeight))
    expect(actual('hill-upper-ground-shadow')).toEqual(projected(WORLD_ELEVATION.levelHeight * 2))
    // The material field now supplies the rim directly from the upper mask.
    expect(indexed.some(item => item.kind === 'hill-mask' && item.level === 2)).toBe(true)
  })

  it('keeps the Kids’ Room bevel inside the authored upper terrace across tiles and around holes', () => {
    const lower = Array.from({ length: 144 }, (_, index) => ({ column: index % 12, row: Math.floor(index / 12) }))
    const upper = lower.filter(({ column, row }) =>
      column >= 2 && column < 10 && row >= 2 && row < 10 && !(column === 6 && row === 6))
    const geometry = buildTrackGeometry({
      routeKind: 'point-to-point',
      points: [{ x: 0, y: -320, surface: 'street' }, { x: 240, y: -320, surface: 'street' }],
      terrain: paintTerrain(paintTerrain(EMPTY_TERRAIN, lower, 'hill'), upper, 'hill2'),
    })
    const contours = geometry.path.terrainSurface.visualLevelTwoContours ?? []
    const components = buildTerrainComponents(contours, 'hill')
    const index = terrainBitmapIndex(geometry, false, 'hill', undefined, { environment: 'kids-room' })
    const items = [...index.values()].flat()
    const masks = items.flatMap(item => item.kind === 'hill-mask' && item.level === 2 ? [item.triangle] : [])
    const serialize = (values: readonly unknown[]) => new Set(values.map(value => JSON.stringify(value)))
    const banks = items.flatMap(item => item.kind === 'hill-upper-bank' ? [item.segment] : [])
    const expectedBanks = contours.flatMap(({ points }) => points.flatMap((start, i) => {
      const end = points[(i + 1) % points.length]
      return end ? splitBankSegment(start, end) : []
    }))

    expect(components[0]?.holes).toHaveLength(1)
    expect(serialize(masks)).toEqual(serialize(components.flatMap(component => tileTerrainComponent(component, GROUND_TILE_SIZE))))
    expect(serialize(banks)).toEqual(serialize(expectedBanks))
    expect(index.get('0:0')?.some(item => item.kind === 'hill-upper-bank' && index.get('1:0')?.includes(item))).toBe(true)
    expect(terrainBitmapIndex(geometry, false, 'hill', undefined, { environment: 'kids-room', snow: true }))
      .toEqual(terrainBitmapIndex(geometry, false, 'hill'))
  })

  it('does not add upper relief for legacy hills or water-only tiles', () => {
    const terrain = paintTerrain(EMPTY_TERRAIN, [{ column: 0, row: 0 }], 'hill')
    const geometry = buildTrackGeometry({
      routeKind: 'point-to-point',
      points: [{ x: 0, y: 320, surface: 'street' }, { x: 240, y: 320, surface: 'street' }],
      terrain,
    })
    const items = [...terrainBitmapIndex(geometry, true, 'all').values()].flat()
    expect(items.some(item => item.kind.startsWith('hill-upper-'))).toBe(false)
    expect(terrainBitmapIndex(geometry, true, 'water').size).toBe(0)
  })

  it('retains the summit and foot of a direct two-level rise at water', () => {
    const hills = Array.from({ length: 64 }, (_, index) => ({ column: index % 8, row: Math.floor(index / 8) }))
    const water = Array.from({ length: 8 }, (_, row) => ({ column: 8, row }))
    const terrain = paintTerrain(paintTerrain(EMPTY_TERRAIN, hills, 'hill2'), water, 'water')
    const geometry = buildTrackGeometry({
      routeKind: 'point-to-point',
      points: [{ x: 0, y: -320, surface: 'street' }, { x: 240, y: -320, surface: 'street' }],
      terrain,
    })
    const shore = terrainBitmapIndex(geometry, true).get('1:0') ?? []
    const slopes = shore.filter(item => item.kind === 'slope')
    const step = WORLD_ELEVATION.levelHeight
    expect(shore.some(item => item.kind === 'water')).toBe(true)
    expect(slopes.some(item => item.level === 1 && item.height > 0 && item.height < step)).toBe(true)
    expect(shore.some(item => item.kind === 'hill-mask' && item.level === 2)).toBe(true)
    expect(shore.filter(item => item.kind === 'hill-mask').every(item =>
      item.triangle.every(point => point.x <= GROUND_TILE_SIZE))).toBe(true)
  })

  it('includes the shallow shelf and sand when a shoreline is just outside a tile', () => {
    expect(WATER_SHALLOW_RADIUS).toBeGreaterThan(WATER_BANK_RADIUS)
    const segments = splitBankSegment({ x: 270, y: 40 }, { x: 270, y: 100 })
    const index = indexBitmapItems(segments, segment => [segment.start, segment.end], WATER_SHALLOW_RADIUS + 2)
    expect(index.get('0:0')).toEqual(segments)
    expect(index.get('1:0')).toEqual(segments)
  })
})
