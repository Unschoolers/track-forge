import { expect, it } from 'vitest'
import type { TerrainCell, Vector2 } from '@/domain/model'
import { type ZoneCell, ZONE_CELL_SIZE } from '@/domain/track/sceneryZones'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { createZonePlacement, type ZoneItem } from '@/presentation/environments/zonePlacement'
import { requireFixture } from '../fixtures/requireFixture'

function harbor(depth: number, points: readonly Vector2[] = [], island?: Vector2) {
  const width = 12
  const cells = Array.from({ length: width * depth }, (_, index): TerrainCell => ({
    column: index % width, row: Math.floor(index / width), kind: 'water',
  }))
  return buildTrackGeometry({
    points: points.map(point => ({ ...point, surface: 'street' })), routeKind: 'point-to-point',
    terrain: { cellSize: ZONE_CELL_SIZE, cells: cells.filter(cell => cell.column !== island?.x || cell.row !== island?.y) },
  })
}

function industrial(x: number, y: number): ZoneCell {
  return { x, y, kind: 'city-industrial', density: 100, seed: 47 }
}

const coast = Array.from({ length: 12 }, (_, x) => industrial(x, -1))
const marina = (items: readonly ZoneItem[]) => items.filter(item => item.feature === 'city-marina')

it('extends painted Cityscape shore into water and agrees across editor windows', () => {
  const geometry = harbor(7)
  const placement = createZonePlacement(coast, geometry, [], [], 'cityscape')
  const full = placement.all()
  const berths = marina(full)
  expect(berths).toHaveLength(3)
  expect(berths.map(({ x }) => x)).toEqual([80, 208, 336])
  for (const berth of berths) {
    expect(berth.angle).toBeCloseTo(0)
    expect(berth.y).toBeCloseTo(33, 0)
    expect(geometry.path.terrainSurface.materialAt({ x: berth.x, y: berth.y - 41 })).toBe('grass')
    expect(geometry.path.terrainSurface.materialAt({ x: berth.x - 26, y: berth.y + 36 })).toBe('water')
  }
  expect(createZonePlacement(coast.toReversed(), geometry, [], [], 'cityscape').all()).toEqual(full)
  expect(placement.itemsIn({ left: 180, right: 250, top: 25, bottom: 80 })).toEqual([berths[1]])
})

it('requires industrial paint on the bank and enough water for both yachts', () => {
  const geometry = harbor(7)
  const dry = createZonePlacement(coast, harbor(0), [], [], 'cityscape')
  const shallow = createZonePlacement(coast, harbor(2), [], [], 'cityscape')
  const offshore = createZonePlacement(coast.map(cell => ({ ...cell, y: 4 })), geometry, [], [], 'cityscape')
  const other = createZonePlacement(coast.map(cell => ({ ...cell, kind: 'city-old-town' })), geometry, [], [], 'cityscape')
  const meadow = createZonePlacement(coast, geometry, [], [], 'grass')
  for (const placement of [dry, shallow, offshore, other, meadow]) expect(marina(placement.all())).toEqual([])
})

it('rejects a land island inside a yacht footprint while keeping neighboring berths', () => {
  const open = marina(createZonePlacement(coast, harbor(7), [], [], 'cityscape').all())
  const island = harbor(7, [], { x: 1, y: 1 })
  const cleared = marina(createZonePlacement(coast, island, [], [], 'cityscape').all())
  expect(open).toHaveLength(3)
  expect(cleared).toEqual(open.slice(1))
})

it('protects a waterfront road and a scaled authored prop independently', () => {
  const geometry = harbor(7)
  const berths = marina(createZonePlacement(coast, geometry, [], [], 'cityscape').all())
  const first = requireFixture(berths[0])
  const prop = { x: first.x - 10, y: first.y - 43, kind: 'city-building', scale: 1.2 }
  const blocked = createZonePlacement(coast, geometry, [], [prop], 'cityscape')
  expect(marina(blocked.all())).toEqual(berths.slice(1))
  const roadside = harbor(7, [{ x: -500, y: -33 }, { x: 500, y: -33 }])
  expect(marina(createZonePlacement(coast, roadside, [], [], 'cityscape').all())).toEqual([])
})

it('turns the marina outward when the shore runs north to south', () => {
  const geometry = harbor(7)
  const placement = createZonePlacement([industrial(-1, 2)], geometry, [], [], 'cityscape')
  const berth = requireFixture(marina(placement.all())[0])
  expect(berth.angle).toBeCloseTo(-Math.PI / 2)
  expect(berth.x).toBeCloseTo(33, 0)
  expect(berth.y).toBe(80)
})
