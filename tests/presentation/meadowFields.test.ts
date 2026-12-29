import { describe, expect, it } from 'vitest'
import type { TerrainMap } from '@/domain/model'
import { MAX_ZONE_DENSITY, type ZoneCell, type ZoneKind, ZONE_CELL_HALF_SIZE, ZONE_CELL_SIZE } from '@/domain/track/sceneryZones'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { createZonePlacement, planZones } from '@/presentation/environments/zonePlacement'
import { ZONE_ROAD_CLEARANCE } from '@/presentation/environments/zonePlacementConstraints'
import { COTTAGE_ROOF_WIDTH } from '@/presentation/environments/meadow/villageArt'
import { STOCK_VEHICLE_ART } from '@/presentation/vehicleBitmapArt'
import { VEHICLE_VISUAL_SCALE } from '@/presentation/vehicleArtwork'
import { requireFixture } from '../fixtures/requireFixture'

const dry: TerrainMap = { cellSize: ZONE_CELL_SIZE, cells: [] }
const open = buildTrackGeometry({ points: [], terrain: dry })
const diagonal = buildTrackGeometry({
  points: [{ x: -512, y: -256, surface: 'street' }, { x: 512, y: 256, surface: 'street' }],
  routeKind: 'point-to-point', terrain: dry,
})
const fieldKinds = ['pasture', 'orchard', 'small-town'] as const

function paint(kind: ZoneKind, left: number, top: number, width: number, height: number): ZoneCell[] {
  return Array.from({ length: width * height }, (_, index) => ({
    x: left + index % width, y: top + Math.floor(index / width), kind, density: MAX_ZONE_DENSITY, seed: 73,
  }))
}

describe('Meadow field brushes', () => {
  it('places both cattle and hay bales in a pasture', () => {
    const items = planZones(paint('pasture', -12, -12, 24, 24), open, [], [])
    expect(new Set(items.map(({ feature }) => feature))).toEqual(new Set(['cow', 'hay-bale']))
  })

  it('keeps both rows of roofs close to two pickup lengths and cattle smaller than a stock car', () => {
    const pickup = STOCK_VEHICLE_ART.yellow.length * VEHICLE_VISUAL_SCALE
    const road = buildTrackGeometry({
      points: [{ x: -800, y: 0, surface: 'street' }, { x: 800, y: 0, surface: 'street' }],
      routeKind: 'point-to-point', terrain: dry,
    })
    const town = planZones(paint('small-town', -15, -9, 30, 18), road, [], []).filter(item => item.feature === 'cottage')
    expect(new Set(town.map(item => Math.round(item.y)))).toEqual(new Set([-240, -125, 125, 240]))
    for (const house of town) {
      expect(Math.cos(house.angle)).toBeCloseTo(-Math.sign(house.y))
      const lengths = house.size * COTTAGE_ROOF_WIDTH / (100 * pickup)
      expect(lengths).toBeGreaterThan(1.85)
      expect(lengths).toBeLessThan(2.05)
    }
    const cows = planZones(paint('pasture', -9, -9, 18, 18), open, [], []).filter(item => item.feature === 'cow')
    expect(cows.length).toBeGreaterThan(0)
    expect(cows.every(cow => cow.size < STOCK_VEHICLE_ART.blue.length * VEHICLE_VISUAL_SCALE)).toBe(true)
  })

  it.each([['open land', open], ['a diagonal road', diagonal]] as const)(
    'lines up fruit trees on alternating signed rows and columns near %s', (_, geometry) => {
      const items = planZones(paint('orchard', -10, -10, 20, 20), geometry, [], []).filter(item => item.feature === 'fruit-tree')
      expect(items.length).toBeGreaterThan(12)
      expect(items.some(({ x, y }) => x < 0 && y < 0)).toBe(true)
      expect(items.some(({ x, y }) => x > 0 && y > 0)).toBe(true)
      for (const { x, y } of items) {
        for (const coordinate of [x, y]) {
          const cell = Math.floor(coordinate / ZONE_CELL_SIZE)
          expect(cell % 2 === 0).toBe(true)
          expect(Math.abs(coordinate - cell * ZONE_CELL_SIZE - ZONE_CELL_HALF_SIZE)).toBeLessThanOrEqual(1.5)
        }
      }
    },
  )

  it('composes the signed brush boundaries consistently in full and bounded windows', () => {
    const zones = [
      ...paint('pasture', -12, -9, 12, 20),
      ...paint('orchard', 0, -9, 12, 20),
      ...paint('small-town', -12, 11, 24, 10),
    ]
    const bounds = {
      left: -5 * ZONE_CELL_SIZE, right: 5 * ZONE_CELL_SIZE,
      top: 2 * ZONE_CELL_SIZE, bottom: 18 * ZONE_CELL_SIZE,
    }
    const placement = createZonePlacement(zones, open, [], [])
    const entire = placement.all()
    const visible = entire.filter(({ x, y }) => x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom)
    expect(new Set(visible.map(({ kind }) => kind))).toEqual(new Set(fieldKinds))
    expect(visible.some(({ feature }) => feature === 'cottage')).toBe(true)
    expect(visible.length).toBeLessThan(entire.length)
    expect(placement.itemsIn(bounds)).toEqual(visible)
    const reordered = createZonePlacement(zones.toReversed(), open, [], [])
    expect(reordered.itemsIn(bounds)).toEqual(visible)
    for (const environment of ['cityscape', 'desert', 'kids-room'] as const) {
      expect(planZones(zones, open, [], [], environment)).toEqual([])
    }
  })

  it.each([
    ['pasture', 'cow'], ['orchard', 'fruit-tree'], ['small-town', 'cottage'],
  ] as const)('keeps %s clear of ponds, roads and authored props', (kind, feature) => {
    const zones = paint(kind, -12, -12, 24, 24)
    const straight = {
      routeKind: 'point-to-point',
      points: [{ x: -1024, y: 0, surface: 'street' }, { x: 1024, y: 0, surface: 'street' }],
    } as const
    const terrain: TerrainMap = {
      ...dry, cells: paint(kind, -6, -11, 12, 7).map(({ x, y }) => ({ column: x, row: y, kind: 'water' })),
    }
    const geometry = buildTrackGeometry({ ...straight, terrain })
    const dryBaseline = planZones(zones, open, [], []).filter(item => item.feature === feature)
    const surface = geometry.path.terrainSurface
    expect(dryBaseline.some(item => surface.materialAt(item) === 'water')).toBe(true)
    expect(dryBaseline.some(item => Math.abs(item.y) < ZONE_ROAD_CLEARANCE)).toBe(true)
    const roadAndPond = planZones(zones, geometry, [], [])
    const blocked = requireFixture(roadAndPond.find(item => item.feature === feature && item.y > 7 * ZONE_CELL_SIZE))
    const prop = { x: blocked.x, y: blocked.y, kind: 'grass-log', scale: 1.5 }
    const protectedItems = planZones(zones, geometry, [], [prop])
    expect(protectedItems.length).toBeGreaterThan(0)
    expect(protectedItems.some(({ x, y }) => x === prop.x && y === prop.y)).toBe(false)
    expect(protectedItems.every(item => surface.materialAt(item) !== 'water')).toBe(true)
    expect(protectedItems.every(item => Math.abs(item.y) >= ZONE_ROAD_CLEARANCE + item.size * Math.SQRT1_2)).toBe(true)
  })
})
