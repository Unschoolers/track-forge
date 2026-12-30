import { terrainTerraceSpans } from '@/presentation/environments/terraceRings'
import { describe, expect, it } from 'vitest'
import { EMPTY_TERRAIN, paintTerrain } from '@/domain/terrain/terrainField'
import type { TerrainMap } from '@/domain/model'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { roadCuts } from '@/presentation/environments/roadCuts'
import { ZONE_ROAD_CLEARANCE } from '@/presentation/environments/zonePlacementConstraints'

const straight = [
  { x: 0, y: -640, surface: 'street' as const },
  { x: 0, y: 640, surface: 'street' as const },
]

function cells(columns: readonly number[]) {
  return columns.flatMap(column => Array.from({ length: 48 }, (_, index) => ({ column, row: index - 24 })))
}

const banks = cells(Array.from({ length: 10 }, (_, i) => i + 2).flatMap(column => [column, -column - 1]))

function pathWithTerrain(terrain: TerrainMap) {
  return buildTrackGeometry({ routeKind: 'point-to-point', points: straight, terrain }).path
}

describe('road cut terrain walls', () => {
  it('builds deterministic walls on both sides of a straight and keeps the road clear', () => {
    const terrain = paintTerrain(EMPTY_TERRAIN, banks, 'hill2')
    const path = pathWithTerrain(terrain)
    const cuts = roadCuts(path, 'grass')

    expect(cuts).toEqual(roadCuts(path, 'grass'))
    for (const side of [-1, 1]) {
      const faces = cuts.filter(({ a }) => side * a.x > 0)
      expect(faces.length).toBeGreaterThan(10)
      expect(faces.every(({ a, b }) => side * a.x >= ZONE_ROAD_CLEARANCE && side * b.x >= ZONE_ROAD_CLEARANCE)).toBe(true)
      expect(faces.slice(1).every(({ a }, i) => faces[i]?.b === a)).toBe(true)
    }
    expect(cuts.every(({ left, right }) => left >= 0 && left < right && right <= 1)).toBe(true)
  })

  it('moves both crests along the road and exposes the facing wall while leaving its foot fixed', () => {
    const path = pathWithTerrain(paintTerrain(EMPTY_TERRAIN, banks, 'hill2'))
    const cuts = roadCuts(path, 'grass')
    for (const side of [-1, 1]) {
      const point = cuts.find(({ a }) => Math.abs(a.y) < 10 && side * a.x > 0)?.a
      if (!point) throw new Error('Missing central wall')
      const { x, y } = point
      point.project(0, y)
      const depth = side * (point.crestX - x)
      expect(depth).toBeGreaterThan(0)
      expect(point.crestY).toBeCloseTo(y)
      point.project(0, y + 160)
      expect(point.crestY).toBeLessThan(y)
      expect(side * (point.crestX - x)).toBeCloseTo(depth)
      point.project(side * 200, y)
      expect(side * (point.crestX - x)).toBeLessThan(depth)
      expect(point).toMatchObject({ x, y })
    }
  })

  it('omits flat and level-one terrain and does not treat a road on top as a cut', () => {
    const levelOne = paintTerrain(EMPTY_TERRAIN, banks, 'hill')
    const roadOnTop = paintTerrain(EMPTY_TERRAIN, cells(Array.from({ length: 25 }, (_, index) => index - 12)), 'hill2')

    expect(roadCuts(pathWithTerrain(EMPTY_TERRAIN), 'grass')).toEqual([])
    expect(roadCuts(pathWithTerrain(levelOne), 'grass')).toEqual([])
    expect(roadCuts(pathWithTerrain(roadOnTop), 'grass')).toEqual([])
  })
})

describe('cliff clearance and scale', () => {
  it.each(['grass', 'desert', 'cityscape', 'kids-room'] as const)('gives a broad %s wall a tower-height rim and hides its far side', environment => {
    const path = pathWithTerrain(paintTerrain(EMPTY_TERRAIN, banks, 'hill2'))
    const points = roadCuts(path, environment).map(cut => cut.a)
    const lip = points.find(a => a.x > 0 && a.width >= 40 && Math.abs(a.y) < 250)
    if (!lip) throw new Error('Missing full cliff')
    lip.project(0, lip.y - 86.4)
    expect(lip.crestY - lip.y).toBeCloseTo(30 / Math.SQRT2, 4)
    lip.project(200, lip.y)
    expect(lip.crestY).toBe(lip.y)
    expect(lip.crestX).toBe(lip.x)
  })

  it('narrows a crest beside a parallel split without reaching either shoulder', () => {
    const terrain = paintTerrain(EMPTY_TERRAIN, cells([2]), 'hill2')
    const main = pathWithTerrain(terrain)
    const arm = buildTrackGeometry({
      routeKind: 'point-to-point', points: straight.map(point => ({ ...point, x: 150 })), terrain,
    }).path
    const cuts = roadCuts({ ...main, splits: [{ id: 'arm', path: arm, entryIndex: 0, exitIndex: 1 }] }, 'grass')
    expect(cuts.length).toBeGreaterThan(10)
    for (const { a } of cuts) {
      for (const cx of [0, 75, 150]) {
        a.project(cx, a.y + 160)
        expect(a.crestX).toBeGreaterThanOrEqual(ZONE_ROAD_CLEARANCE)
        expect(a.crestX).toBeLessThanOrEqual(150 - ZONE_ROAD_CLEARANCE)
      }
    }
  })

  it('distinguishes a direct drop from a shelf away from the road', () => {
    const inner = cells([8, 9, 10, 11])
    const shelf = paintTerrain(EMPTY_TERRAIN, cells([6, 7, 8, 9, 10, 11, 12, 13]), 'hill')
    const cliffs = (ground: TerrainMap) => {
      const path = pathWithTerrain(paintTerrain(ground, inner, 'hill2'))
      return terrainTerraceSpans(path, 'grass').filter(({ a }) => a.upper && a.cliff > 0 && Math.abs(a.y) < 200)
    }
    expect(cliffs(EMPTY_TERRAIN).length).toBeGreaterThan(10)
    expect(cliffs(shelf)).toEqual([])
  })
})
