import { joinCityPavements, pavementPoint } from '@/presentation/environments/streetJoins'
import { distance } from '@/domain/geometry/math'
import { ZONE_CELL_SIZE } from '@/domain/track/sceneryZones'
import { requireFixture } from '../fixtures/requireFixture'
import { expect, it } from 'vitest'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { createZonePlacement, planZones, type ZoneItem } from '@/presentation/environments/zonePlacement'
import { BACK_ROW_SETBACK, FRONT_ROW_SETBACK, STREET_JOIN_REACH, streetFrontages } from '@/presentation/environments/streetFrontages'
import { DRIFT_ZONE_ROAD_CLEARANCE, ZONE_ROAD_CLEARANCE, zoneRoadLookup } from '@/presentation/environments/zonePlacementConstraints'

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

it('curves each pavement toward the road on the outside and away on the inside of a turn', () => {
  const cells = Array.from({ length: 26 * 26 }, (_, i) => ({
    x: i % 26, y: Math.floor(i / 26), seed: 11, density: 100, kind: 'city-downtown' as const,
  }))
  const buildings = planZones(cells, geometry, [], [], 'cityscape').filter(item => item.feature === 'downtown-block')
  const curbs = buildings.filter(item =>
    item.x > 100 && item.y > 100 && Math.abs(zoneRoadLookup(path)(item).distance - FRONT_ROW_SETBACK) < 4)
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
    expect(lot.frontage?.rightNeighbor).toBe(next.feature)
    expect(next.frontage?.leftNeighbor).toBe(lot.feature)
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

it('retains Cityscape frontage rows and shifts their lots outside the Drift cones', () => {
  const standard = blocks(planZones(cityCells, straight, [], [], 'cityscape'))
  const placement = createZonePlacement(cityCells, straight, [], [], { environmentId: 'cityscape', roadClearance: DRIFT_ZONE_ROAD_CLEARANCE })
  const drift = blocks(placement.all())
  const driftSetback = FRONT_ROW_SETBACK + DRIFT_ZONE_ROAD_CLEARANCE - ZONE_ROAD_CLEARANCE
  expect(standard.some(item => Math.abs(Math.abs(item.y) - FRONT_ROW_SETBACK) < 1)).toBe(true)
  expect(drift.some(item => Math.abs(Math.abs(item.y) - driftSetback) < 1)).toBe(true)
  expect(drift.every(item => Math.abs(item.y) - item.size * Math.SQRT1_2 >= DRIFT_ZONE_ROAD_CLEARANCE)).toBe(true)
})

it('opens both sides of an erased address while keeping the next joins intact', () => {
  const frontRow = (items: readonly ZoneItem[]) => blocks(items)
    .filter(b => Math.abs(b.y + FRONT_ROW_SETBACK) < 1).sort((a, b) => a.x - b.x)
  const baseline = frontRow(planZones(cityCells, straight, [], [], 'cityscape'))
  expect(baseline.length).toBeGreaterThan(10)
  expect(baseline.slice(1, -1).every(item => item.frontage?.left && item.frontage?.right)).toBe(true)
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
  expect(left.rightNeighbor).toBeUndefined()
  expect(right.leftNeighbor).toBeUndefined()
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
  expect(left.frontage?.rightNeighbor).toBe('freight-block')
  expect(right.frontage?.leftNeighbor).toBe('freight-block')
  for (const depth of [-49, 31, 48]) {
    const end = worldPoint(left, 1, depth)
    const start = worldPoint(right, -1, depth)
    expect(end.x).toBeCloseTo(start.x, 6)
    expect(end.y).toBeCloseTo(start.y, 6)
    expect(worldPoint(left, 0, depth).y).toBeCloseTo(end.y, 6)
  }
})

it('joins just the surviving grid neighbors in the same row, including outside the window', () => {
  const home = { kind: 'city-old-town', y: -12, seed: 11, density: 100 } as const
  const cells = [
    { ...home, x: -4 },
    { ...home, x: 0, kind: 'city-industrial' as const },
    { ...home, x: 4, kind: 'city-downtown' as const },
    { ...home, x: 0, y: -8 },
  ]
  const empty = buildTrackGeometry({ points: [], terrain })
  const placement = createZonePlacement(cells, empty, [], [], 'cityscape')
  const gridRow = (items: readonly ZoneItem[]) => items.filter(item =>
    item.frontage?.grid && Math.floor(item.y / ZONE_CELL_SIZE) === home.y).sort((a, b) => a.x - b.x)
  const before = placement.all()
  const [left, middle, right] = gridRow(before)
  expect(left?.frontage).toMatchObject({ rightNeighbor: 'freight-block' })
  expect(middle?.frontage).toMatchObject({ leftNeighbor: 'old-town-block', rightNeighbor: 'downtown-block' })
  expect(right?.frontage).toMatchObject({ leftNeighbor: 'freight-block' })
  const center = requireFixture(middle)
  const bounds = { left: center.x - 1, top: center.y - 1, right: center.x + 1, bottom: center.y + 1 }
  expect(placement.itemsIn(bounds)).toEqual([center])

  const erased = planZones(cells.filter(cell => cell.kind !== 'city-industrial'), empty, [], [], 'cityscape')
  const survivors = gridRow(erased)
  expect(survivors.map(item => item.frontage?.grid)).toEqual([left?.frontage?.grid, right?.frontage?.grid])
  expect(erased.every(item => !item.frontage?.leftNeighbor && !item.frontage?.rightNeighbor)).toBe(true)
})

it('plants rejected back-grid lots and restores the join when a manual prop frees the lot', () => {
  const road = buildTrackGeometry({
    terrain, routeKind: 'point-to-point',
    points: [{ x: -2048, y: -26, surface: 'street' }, { x: 2048, y: -26, surface: 'street' }],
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

  const neighbor = { ...rear, x: 4 }
  const cells = [front, rear, neighbor]
  const before = planZones(cells, road, [], [], 'cityscape')
  const existing = requireFixture(before.find(item => item.frontage?.grid))
  expect(existing.frontage?.rightNeighbor).toBeUndefined()
  const manual = { x: 410, y: -210, kind: 'city-building', scale: 1.5 }
  expect(distance(existing, manual)).toBeGreaterThan(280)
  const after = planZones(cells, road, [], [manual], 'cityscape')
  const restored = requireFixture(after.find(item => item.frontage?.grid && item.x > existing.x))
  expect(restored.frontage?.leftNeighbor).toBe('old-town-block')
  expect(after.filter(item => distance(item, manual) > 280)).toEqual([
    { ...existing, frontage: { ...existing.frontage, rightNeighbor: 'old-town-block' } },
  ])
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
  expect(first.frontage?.rightNeighbor).toBe('freight-block')
  expect(next.frontage?.leftNeighbor).toBe('freight-block')
  for (const depth of [-49, 31, 48]) {
    const end = worldPoint(first, 1, depth)
    const start = worldPoint(next, -1, depth)
    expect(end.x).toBeCloseTo(start.x, 6)
    expect(end.y).toBeCloseTo(start.y, 6)
  }
  expect(joined[2]).toBe(rear)
})

it('joins mixed frontage ends at the same depths on a bend with unequal lot sizes', () => {
  const home = { kind: 'city-old-town', feature: 'old-town-block', size: 98, phase: 0, variant: 1, x: 0, y: 0, angle: 0 } as const
  const yard = { ...home, kind: 'city-industrial', feature: 'freight-block', size: 91, x: 93, y: 26, angle: .35 } as const
  const items = [home, yard]
  const joined = joinCityPavements(items, items.map(item => ({ item })))
  const first = requireFixture(joined[0])
  const next = requireFixture(joined[1])
  expect(first.frontage?.rightNeighbor).toBe('freight-block')
  expect(next.frontage?.leftNeighbor).toBe('old-town-block')
  for (const depth of [28, 31, 48, 50]) {
    const end = worldPoint(first, 1, depth)
    const start = worldPoint(next, -1, depth)
    expect(end.x).toBeCloseTo(start.x, 6)
    expect(end.y).toBeCloseTo(start.y, 6)
  }

  const tight = [home, { ...yard, x: 91, y: 35, angle: 40 * Math.PI / 180 }]
  expect(joinCityPavements(tight, tight.map(item => ({ item })))).toEqual(tight)
})

it('uses only reciprocal frontage ends when two lots can meet the same side', () => {
  const yard = { kind: 'city-industrial', feature: 'freight-block', size: 96, phase: 0, variant: 1, x: 0, y: 0, angle: 0 } as const
  const depot = { ...yard, x: 112, y: 49, angle: .2 }
  const shop = { ...yard, kind: 'city-old-town', feature: 'old-town-block', x: 116, y: -41.5, angle: -.2 } as const
  const items = [yard, shop, depot]
  const winners = items.map(item => ({ item }))
  expect(joinCityPavements([yard, shop], winners.slice(0, 2))[0]?.frontage?.rightNeighbor).toBe('old-town-block')
  const joined = joinCityPavements(items, winners)
  expect(joined[0]?.frontage?.rightNeighbor).toBe('freight-block')
  expect(joined[1]).toBe(shop)
  expect(joined[2]?.frontage?.leftNeighbor).toBe('freight-block')
  expect(joinCityPavements(items, winners.toReversed())).toEqual(joined)
})

const STREET_COLUMNS = 256
const STREET_ROWS = [-BACK_ROW_SETBACK, -FRONT_ROW_SETBACK, FRONT_ROW_SETBACK, BACK_ROW_SETBACK]
  .map(setback => Math.floor(setback / ZONE_CELL_SIZE))
const streetLimit = STREET_COLUMNS * ZONE_CELL_SIZE / 2
const longStreet = buildTrackGeometry({
  terrain,
  routeKind: 'point-to-point',
  points: [{ x: -streetLimit, y: 0, surface: 'street' }, { x: streetLimit, y: 0, surface: 'street' }],
})

function frontageCells(kind: 'city-old-town' | 'city-downtown' | 'city-industrial') {
  return STREET_ROWS.flatMap(y => Array.from({ length: STREET_COLUMNS }, (_, i) => ({
    x: i - STREET_COLUMNS / 2, y, seed: 37, density: 100, kind,
  })))
}

it.each([
  ['city-old-town', 'old-town-block', 12, 113],
  ['city-downtown', 'downtown-block', 8, 113],
  ['city-industrial', 'freight-block', 12, 114],
] as const)('lines both %s street rows with full-scale buildings of varied designs', (kind, feature, count, minSize) => {
  const cells = frontageCells(kind)
  const lots = planZones(cells, longStreet, [], [], 'cityscape').filter(item => item.feature === feature)
  const addresses = streetFrontages(longStreet.path)
  expect(lots.length).toBe(addresses.size)
  const sortedRow = (line: number) => lots.filter(item => Math.abs(item.y - line) < 1).sort((a, b) => a.x - b.x)
  const near = sortedRow(FRONT_ROW_SETBACK)
  const far = sortedRow(BACK_ROW_SETBACK)
  for (const row of [sortedRow(-BACK_ROW_SETBACK), sortedRow(-FRONT_ROW_SETBACK), near, far]) {
    expect(row.every(item => item.size >= minSize && item.size <= 120)).toBe(true)
    expect(row.every(item => Math.abs(item.y) >= ZONE_ROAD_CLEARANCE + item.size * Math.SQRT1_2)).toBe(true)
    const variants = row.map(item => item.variant)
    expect(variants.length).toBeGreaterThan(count * 2)
    expect(new Set(variants).size).toBe(count)
    expect(row.slice(1).every((item, i) => {
      const previous = requireFixture(row[i])
      return item.x - previous.x > STREET_JOIN_REACH || item.variant !== previous.variant
    })).toBe(true)
    expect(variants.slice(count)).not.toEqual(variants.slice(0, -count))
  }
  expect(near.slice(0, count).map(item => item.variant)).not.toEqual(far.slice(0, count).map(item => item.variant))
  const repainted = planZones(cells.toReversed(), longStreet, [], [], 'cityscape')
  expect(repainted.filter(item => item.feature === feature)).toEqual(lots)
})

it('reserves cranes for a subset of the industrial frontage beside the road', () => {
  const lots = planZones(frontageCells('city-industrial'), longStreet, [], [], 'cityscape')
  const near = lots.filter(item => item.feature === 'freight-block' && Math.abs(Math.abs(item.y) - FRONT_ROW_SETBACK) < 1)
  const cranes = lots.filter(item => item.crane)
  expect(cranes.every(item => near.includes(item))).toBe(true)
  expect(new Set(cranes.map(item => item.variant))).toEqual(new Set([0, 7, 11]))
  expect(cranes.length / near.length).toBeGreaterThan(.15)
  expect(cranes.length / near.length).toBeLessThan(.35)
})
