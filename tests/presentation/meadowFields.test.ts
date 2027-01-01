import { describe, expect, it } from 'vitest'
import type { TerrainMap } from '@/domain/model'
import { MAX_ZONE_DENSITY, type ZoneCell, type ZoneKind, ZONE_CELL_HALF_SIZE, ZONE_CELL_SIZE } from '@/domain/track/sceneryZones'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { createZonePlacement, planZones } from '@/presentation/environments/zonePlacement'
import { ZONE_ROAD_CLEARANCE } from '@/presentation/environments/zonePlacementConstraints'
import { BACK_ROW_SETBACK, FRONT_ROW_SETBACK } from '@/presentation/environments/streetFrontages'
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
  it('keeps cattle and hay in the clear around livestock shelters', () => {
    const items = planZones(paint('pasture', -12, -12, 24, 24), open, [], [])
    expect(new Set(items.map(({ feature }) => feature))).toEqual(new Set(['cow', 'hay-bale', 'hedgerow', 'farmstead']))
    const barns = items.filter(item => item.feature === 'farmstead')
    const herd = items.filter(item => item.feature === 'cow')
    expect(barns.length).toBeLessThan(herd.length)
    for (const barn of barns) {
      expect(barn.size).toBeGreaterThan(STOCK_VEHICLE_ART.yellow.length * VEHICLE_VISUAL_SCALE * 2)
      expect(herd.every(cow => Math.hypot(cow.x - barn.x, cow.y - barn.y) >= (cow.size + barn.size) / 2)).toBe(true)
    }
  })

  it('keeps cottages and markets at the same scale in both street rows and cattle smaller than a car', () => {
    const pickup = STOCK_VEHICLE_ART.yellow.length * VEHICLE_VISUAL_SCALE
    const road = buildTrackGeometry({
      points: [{ x: -800, y: 0, surface: 'street' }, { x: 800, y: 0, surface: 'street' }],
      routeKind: 'point-to-point', terrain: dry,
    })
    const addresses = planZones(paint('small-town', -15, -9, 30, 18), road, [], [])
    const town = addresses.filter(item => item.feature === 'cottage')
    const markets = addresses.filter(item => item.feature === 'market')
    expect(markets.length).toBeGreaterThan(0)
    expect(markets.length).toBeLessThan(town.length)
    for (const market of markets) {
      expect(Math.cos(market.angle)).toBeCloseTo(-Math.sign(market.y))
      expect(market.size).toBeGreaterThan(2 * pickup)
      expect(market.size).toBeGreaterThanOrEqual(113)
      expect(market.size).toBeLessThanOrEqual(120)
      expect(town.every(house => Math.hypot(house.x - market.x, house.y - market.y) > market.size)).toBe(true)
    }
    expect(new Set(town.map(item => Math.round(item.y)))).toEqual(new Set([
      -BACK_ROW_SETBACK, -FRONT_ROW_SETBACK, FRONT_ROW_SETBACK, BACK_ROW_SETBACK,
    ]))
    for (const house of town) {
      expect(Math.cos(house.angle)).toBeCloseTo(-Math.sign(house.y))
      expect(house.variant >= 4).toBe(Math.abs(house.y) > 200)
      const lengths = house.size * COTTAGE_ROOF_WIDTH / (100 * pickup)
      expect(lengths).toBeGreaterThan(2.30)
      expect(lengths).toBeLessThan(2.45)
    }
    const cows = planZones(paint('pasture', -9, -9, 18, 18), open, [], []).filter(item => item.feature === 'cow')
    expect(cows.length).toBeGreaterThan(0)
    expect(cows.every(cow => cow.size < STOCK_VEHICLE_ART.blue.length * VEHICLE_VISUAL_SCALE)).toBe(true)
  })

  it.each([['open land', open], ['a diagonal road', diagonal]] as const)(
    'staggers signed orchard rows by one cell near %s', (_, geometry) => {
      const items = planZones(paint('orchard', -10, -10, 20, 20), geometry, [], []).filter(item => item.feature === 'fruit-tree')
      expect(items.length).toBeGreaterThan(12)
      expect(items.some(({ x, y }) => x < 0 && y < 0)).toBe(true)
      expect(items.some(({ x, y }) => x > 0 && y > 0)).toBe(true)
      const columns = new Set<number>()
      for (const { x, y } of items) {
        const row = Math.floor(y / ZONE_CELL_SIZE)
        const column = Math.floor(x / ZONE_CELL_SIZE)
        expect(row % 2 === 0).toBe(true)
        expect((column + row / 2) % 2 === 0).toBe(true)
        columns.add(Math.abs(column % 2))
        for (const coordinate of [x, y]) {
          const cell = Math.floor(coordinate / ZONE_CELL_SIZE)
          expect(Math.abs(coordinate - cell * ZONE_CELL_SIZE - ZONE_CELL_HALF_SIZE)).toBeLessThanOrEqual(4.5)
        }
      }
      expect(columns).toEqual(new Set([0, 1]))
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
