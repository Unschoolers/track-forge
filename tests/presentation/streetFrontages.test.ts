import { joinCityPavements, pavementPoint } from '@/presentation/environments/streetJoins'
import { ZONE_CELL_SIZE } from '@/domain/track/sceneryZones'
import { requireFixture } from '../fixtures/requireFixture'
import { expect, it } from 'vitest'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { createZonePlacement, planZones, type ZoneItem } from '@/presentation/environments/zonePlacement'
import { frontageStyle, streetFrontages } from '@/presentation/environments/streetFrontages'
import { zoneRoadLookup } from '@/presentation/environments/zonePlacementConstraints'

const terrain = { cellSize: 32, cells: [] }
const arc = Array.from({ length: 25 }, (_, index) => ({
  x: 500 * Math.cos(index * Math.PI / 48), y: 500 * Math.sin(index * Math.PI / 48), surface: 'street' as const,
}))
const geometry = buildTrackGeometry({ terrain, routeKind: 'point-to-point', points: arc })
const { path } = geometry
const straight = buildTrackGeometry({
  terrain,
  routeKind: 'point-to-point',
  points: [{ x: -2048, y: 0, surface: 'street' }, { x: 2048, y: 0, surface: 'street' }],
})

const cityCells = Array.from({ length: 48 * 32 }, (_, index) => ({
  x: index % 48 - 24,
  y: Math.floor(index / 48) - 16,
  seed: 37,
  density: 100,
  kind: 'city-downtown' as const,
}))

function blocks(items: readonly ZoneItem[]): ZoneItem[] {
  return items.filter(item => item.feature === 'downtown-block')
}

it('fits two parallel rows around a bend, reserving extra lots along the outer edge', () => {
  const lots = streetFrontages(path)
  expect(streetFrontages(path)).toBe(lots)
  const positions = [...lots.values()]
  expect(new Set(positions.map(p => p.setback)).size).toBe(2)
  const outside = positions.filter(p => Math.hypot(p.x, p.y) > 500)
  expect(outside.length).toBeGreaterThan(positions.length / 2)
  const sample = zoneRoadLookup(path)
  for (const lot of positions) expect(Math.abs(sample(lot).distance - lot.setback)).toBeLessThan(4)
})

it('varies neighboring façades predictably and preserves the sequence under a density edit', () => {
  const cell = { x: 1, y: 2, seed: 11, density: 100, kind: 'city-old-town' } as const
  const styles = [...streetFrontages(path).values()].map(lot => frontageStyle(cell, lot))
  expect(new Set(styles).size).toBe(8)
  expect(styles.slice(1, 8).every((style, i) => style !== styles[i])).toBe(true)
  expect([...streetFrontages(path).values()].map(lot => frontageStyle({ ...cell, density: 30 }, lot))).toEqual(styles)
})

it('curves each pavement toward the road on the outside and away on the inside of a turn', () => {
  const cells = Array.from({ length: 26 * 26 }, (_, i) => ({
    x: i % 26, y: Math.floor(i / 26), seed: 11, density: 100, kind: 'city-downtown' as const,
  }))
  const buildings = planZones(cells, geometry, [], [], 'cityscape').filter(item => item.feature === 'downtown-block')
  const curbs = buildings.filter(item => item.x > 100 && item.y > 100 && Math.abs(zoneRoadLookup(path)(item).distance - 125) < 4)
  const outside = curbs.filter(item => Math.hypot(item.x, item.y) > 500)
  const inside = curbs.filter(item => Math.hypot(item.x, item.y) < 500)
  expect(outside.length).toBeGreaterThan(inside.length)
  expect(inside.length).toBeGreaterThan(0)
  expect(outside.every(item => (item.bend ?? 0) > 0)).toBe(true)
  expect(inside.every(item => (item.bend ?? 0) < 0)).toBe(true)
})

function worldPoint(item: ZoneItem, side: number, depth: number) {
  const { x, y } = pavementPoint(item, side, depth)
  const scale = item.size / 100
  return {
    x: item.x + scale * (x * Math.cos(item.angle) - y * Math.sin(item.angle)),
    y: item.y + scale * (x * Math.sin(item.angle) + y * Math.cos(item.angle)),
  }
}

it('shares both edges of a curved walk at every joined address, including uneven facades', () => {
  const lots = blocks(planZones(cityCells, geometry, [], [], 'cityscape'))
  const joined = lots.filter(item => item.frontage?.right && Math.abs(item.bend ?? 0) > .01)
  expect(joined.length).toBeGreaterThan(2)
  for (const lot of joined) {
    const near = worldPoint(lot, 1, 28)
    const next = requireFixture(lots.find(other => {
      if (!other.frontage?.left) return false
      const edge = worldPoint(other, -1, 28)
      return Math.hypot(edge.x - near.x, edge.y - near.y) < .001
    }))
    const far = worldPoint(lot, 1, 50)
    const end = worldPoint(next, -1, 50)
    expect(far.x).toBeCloseTo(end.x, 6)
    expect(far.y).toBeCloseTo(end.y, 6)
  }
})

it('keeps both joins even in a window that excludes the neighboring buildings', () => {
  const placement = createZonePlacement(cityCells, straight, [], [], 'cityscape')
  const lot = requireFixture(blocks(placement.all()).find(item => item.frontage?.left && item.frontage?.right))
  const bounds = { left: lot.x - 1, right: lot.x + 1, top: lot.y - 1, bottom: lot.y + 1 }
  expect(placement.itemsIn(bounds)).toEqual([lot])
})

it('opens both sides of an erased address while keeping the next joins intact', () => {
  const frontRow = (items: readonly ZoneItem[]) => blocks(items).filter(b => Math.abs(b.y + 125) < 1).sort((a, b) => a.x - b.x)
  const baseline = frontRow(planZones(cityCells, straight, [], [], 'cityscape'))
  const erased = requireFixture(baseline[3])
  const column = Math.floor(erased.x / ZONE_CELL_SIZE)
  const row = Math.floor(erased.y / ZONE_CELL_SIZE)
  const revised = cityCells.filter(cell => cell.x !== column || cell.y !== row)
  const remaining = frontRow(planZones(revised, straight, [], [], 'cityscape'))
  expect(remaining.map(b => b.x)).toEqual(baseline.filter(b => b !== erased).map(b => b.x))
  expect(erased.frontage?.left).toBeDefined()
  expect(erased.frontage?.right).toBeDefined()
  const left = requireFixture(remaining[2]?.frontage)
  const right = requireFixture(remaining[3]?.frontage)
  expect(left.right).toBeUndefined()
  expect(right.left).toBeUndefined()
  expect(left.left).toEqual(requireFixture(baseline[2]?.frontage?.left))
  expect(right.right).toEqual(requireFixture(baseline[4]?.frontage?.right))
  expect(remaining.slice(4)).toEqual(baseline.slice(5))
})

it('aligns the service rail and loading lane across the jittered back grid', () => {
  const cells = [0, 4].map(x => ({ kind: 'city-industrial' as const, x, y: -12, seed: 11, density: 100 }))
  const empty = buildTrackGeometry({ points: [], terrain })
  const lots = planZones(cells, empty, [], [], 'cityscape').filter(b => b.feature === 'freight-block').sort((a, b) => a.x - b.x)
  const left = requireFixture(lots[0])
  const right = requireFixture(lots[1])
  for (const depth of [-49, 31, 48]) {
    const end = worldPoint(left, 1, depth)
    const start = worldPoint(right, -1, depth)
    expect(end.x).toBeCloseTo(start.x, 6)
    expect(end.y).toBeCloseTo(start.y, 6)
    expect(worldPoint(left, 0, depth).y).toBeCloseTo(end.y, 6)
  }
})

it('plants space vacated by a rejected block at the edge of the back grid', () => {
  const road = buildTrackGeometry({
    terrain, routeKind: 'point-to-point',
    points: [{ x: -2048, y: -50, surface: 'street' }, { x: 2048, y: -50, surface: 'street' }],
  })
  const rear = { kind: 'city-old-town' as const, x: 8, y: -12, seed: 1, density: 100 }
  const front = { ...rear, x: 9, y: -10 }
  const onlyRear = planZones([rear], road, [], [], 'cityscape')
  const together = createZonePlacement([front, rear], road, [], [], 'cityscape')
  expect(onlyRear.map(b => b.feature)).toEqual(['old-town-block'])
  const all = together.all()
  expect(all.map(b => b.feature)).toEqual(['tree', 'old-town-block'])
  const bed = { left: 256, right: 288, top: -384, bottom: -352 }
  expect(together.itemsIn(bed)).toEqual([all[0]])
})

it('meets at the ends of the rail and loading lane around a tight cargo bend without joining the rear row', () => {
  const base = { kind: 'city-industrial', feature: 'freight-block', size: 94, phase: 0, variant: 1 } as const
  const a = { ...base, x: 0, y: 0, angle: 0 }
  const b = { ...base, x: 91, y: 35, angle: 40 * Math.PI / 180 }
  const rear = { ...base, x: 0, y: -115, angle: 0 }
  const items = [a, b, rear]
  const joined = joinCityPavements(items, items.map(item => ({ item })))
  const first = requireFixture(joined[0])
  const next = requireFixture(joined[1])
  for (const depth of [-49, 31, 48]) {
    const end = worldPoint(first, 1, depth)
    const start = worldPoint(next, -1, depth)
    expect(end.x).toBeCloseTo(start.x, 6)
    expect(end.y).toBeCloseTo(start.y, 6)
  }
  expect(joined[2]).toBe(rear)
})

it('staggering cargo lots preserves a different sequence on each straight row', () => {
  const cells = cityCells.map(cell => ({ ...cell, kind: 'city-industrial' as const }))
  const lots = planZones(cells, straight, [], [], 'cityscape').filter(item => item.feature === 'freight-block')
  const styles = (line: number) => lots.filter(item => Math.abs(item.y - line) < 1)
    .sort((a, b) => a.x - b.x).map(item => item.variant)
  for (const y of [125, 240]) expect(new Set(styles(y)).size).toBe(4)
  const repainted = planZones(cells.toReversed(), straight, [], [], 'cityscape')
  expect(repainted.filter(item => item.feature === 'freight-block')).toEqual(lots)
})
