import { expect, it, vi } from 'vitest'
import { ROAD_GEOMETRY } from '@/domain/config'
import { distance } from '@/domain/geometry/math'
import type { TerrainMap, Vector2 } from '@/domain/model'
import { MAX_ZONE_CELLS, MAX_ZONE_DENSITY, type ZoneCell, type ZoneKind, ZONE_CELL_SIZE, ZONE_WORLD_LIMIT } from '@/domain/track/sceneryZones'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { DISTRICT_COUNTS, DISTRICT_FINISHES } from '@/presentation/environments/districtCatalog'
import { lotsOverlap } from '@/presentation/environments/desert/lotSpacing'
import { zoneCellIndex } from '@/domain/track/zoneCellIndex'
import { featherZoneFringe, zoneBoundary, ZONE_FRINGE_REACH } from '@/presentation/environments/zoneFringe'
import { createZonePlacement, planZones, type ZoneItem } from '@/presentation/environments/zonePlacement'
import { CROWD_ROAD_LIMIT, DRIFT_ZONE_ROAD_CLEARANCE, ZONE_ROAD_CLEARANCE, ZonePointIndex, zoneRoadLookup } from '@/presentation/environments/zonePlacementConstraints'
import { requireFixture } from '../fixtures/requireFixture'
import { splitStage } from '../fixtures/splitStage'

const dry: TerrainMap = { cellSize: ZONE_CELL_SIZE, cells: [] }
const empty = buildTrackGeometry({ points: [], terrain: dry })
const straightRoad = {
  routeKind: 'point-to-point',
  points: [{ x: -2048, y: 0, surface: 'street' }, { x: 2048, y: 0, surface: 'street' }],
} as const
const straight = buildTrackGeometry({ ...straightRoad, terrain: dry })
const CROWD_GROWTH_LIMIT = 1.28
const CROWD_SPACING_RATIO = 0.53
const CROWD_ROAD_FOOTPRINT_RATIO = 0.44

function grid(kind: ZoneKind, x: number, y: number, width: number, height: number): ZoneCell[] {
  return Array.from({ length: width * height }, (_, index) => ({
    x: x + index % width, y: y + Math.floor(index / width), kind, density: MAX_ZONE_DENSITY, seed: 73,
  }))
}

function cellOf(item: Vector2): Vector2 {
  return { x: Math.floor(item.x / ZONE_CELL_SIZE), y: Math.floor(item.y / ZONE_CELL_SIZE) }
}

function features(items: readonly ZoneItem[]): string[] {
  return [...new Set(items.map(item => item.feature))].sort()
}

it('scans signed buckets in row, column and insertion order across empty rows', () => {
  const index = new ZonePointIndex<Vector2>()
  const points = [{ x: 5, y: 8 }, { x: 0, y: -130 }, { x: -1, y: 0 }, { x: 3, y: 6 }, { x: 500, y: 0 }]
  for (const point of points) index.add(point)
  expect([...index.nearby({ x: 0, y: 0 }, 150)]).toEqual([points[1], points[2], points[0], points[3]])
})

it('skips missing zones and deterministically composes layers on signed grid coordinates', () => {
  const cells = grid('forest', -16, -16, 16, 16)
  const a = planZones(cells, empty, [], [])
  expect(planZones([], empty, [], [])).toEqual([])
  expect(planZones(cells.toReversed(), empty, [], [])).toEqual(a)
  expect(features(a)).toEqual(['birch', 'flowers', 'log', 'pine', 'shrub', 'tree'])
  expect(a.every(item => item.x < 0 && item.y < 0 && item.variant >= 0 && item.variant < 4 && item.phase >= 0 && item.phase < 1)).toBe(true)
  expect(a.every(item => cells.some(cell => distance(cell, cellOf(item)) === 0))).toBe(true)
  expect(['tree', 'birch', 'pine']).toContain(a.at(-1)?.feature)
  expect(planZones(cells.map(cell => ({ ...cell, seed: 74 })), empty, [], [])).not.toEqual(a)
})

it('keeps generated scenery and grown spectator groups outside the wider Drift corridor', () => {
  const cells = [...grid('forest', -10, -8, 20, 8), ...grid('spectators', -10, 0, 20, 8)]
  const standard = planZones(cells, straight, [], [])
  const drift = createZonePlacement(cells, straight, [], [], { environmentId: 'grass', roadClearance: DRIFT_ZONE_ROAD_CLEARANCE }).all()
  const gap = ({ y, size, feature }: ZoneItem) => Math.abs(y) - size * (feature === 'crowd' ? CROWD_ROAD_FOOTPRINT_RATIO : Math.SQRT1_2)
  expect(standard.some(item => gap(item) < DRIFT_ZONE_ROAD_CLEARANCE)).toBe(true)
  expect(drift.some(item => item.feature === 'crowd')).toBe(true)
  expect(drift.some(item => item.feature !== 'crowd')).toBe(true)
  for (const item of drift) expect(gap(item)).toBeGreaterThanOrEqual(DRIFT_ZONE_ROAD_CLEARANCE - Number.EPSILON * 100)
})

it('makes dark woodland taller and denser, with fewer flowers', () => {
  const forest = planZones(grid('forest', 0, 0, 16, 16), empty, [], [])
  const dark = planZones(grid('dark-forest', 0, 0, 16, 16), empty, [], [])
  const isTree = (item: ZoneItem) => ['tree', 'birch', 'pine'].includes(item.feature)
  const forestTrees = forest.filter(isTree)
  const darkTrees = dark.filter(isTree)
  const mean = (items: readonly ZoneItem[]) => items.reduce((total, item) => total + item.size, 0) / items.length
  expect(darkTrees.length).toBeGreaterThan(forestTrees.length)
  expect(mean(darkTrees)).toBeGreaterThan(mean(forestTrees))
  expect(dark.filter(item => item.feature === 'flowers').length).toBeLessThan(forest.filter(item => item.feature === 'flowers').length)
})

it('places a car-scale farm on a roomy pasture between the old farm grid lines', () => {
  const cells = grid('pasture', -5, 5, 5, 7).map(cell => ({ ...cell, density: 55 }))
  const placement = createZonePlacement(cells, straight, [], [])
  const farms = placement.all().filter(item => item.feature === 'farmstead')
  expect(farms).toHaveLength(1)
  const [farm] = farms
  if (!farm) throw new Error('Expected a farmstead')
  expect(farm.size).toBeGreaterThanOrEqual(140)
  expect(farm.y).toBeGreaterThan(ZONE_ROAD_CLEARANCE + farm.size * Math.SQRT1_2)
  expect(placement.itemsIn({ left: farm.x - 1, right: farm.x + 1, top: farm.y - 1, bottom: farm.y + 1 })).toEqual(farms)
  expect(createZonePlacement(cells.toReversed(), straight, [], []).all()).toEqual(placement.all())
})

it('keeps farms out of narrow strokes, low-density pasture, obstacles and water', () => {
  const cells = grid('pasture', 3, 6, 6, 6)
  const trees = [{ x: 192, y: 288, scale: 2 }]
  const flooded = buildTrackGeometry({ ...straightRoad, terrain: { cellSize: ZONE_CELL_SIZE,
    cells: cells.map(({ x, y }) => ({ column: x, row: y, kind: 'water' })),
  } })
  const farmFeatures = (items: readonly ZoneItem[]) => items.filter(({ feature }) => feature === 'farmstead')
  expect(farmFeatures(planZones(cells, straight, [], []))).toHaveLength(1)
  expect(farmFeatures(planZones(cells.filter(cell => cell.x === 6), straight, [], []))).toEqual([])
  expect(farmFeatures(planZones(cells.map(cell => ({ ...cell, density: 10 })), straight, [], []))).toEqual([])
  expect(farmFeatures(planZones(cells, straight, trees, []))).toEqual([])
  expect(farmFeatures(planZones(cells, flooded, [], []))).toEqual([])
})

it.each([
  ['forest', 'pasture', 'flowers'],
  ['city-park', 'city-old-town', 'shrub'],
  ['desert-canyon', 'desert-oasis', 'stones'],
  ['kids-cozy', 'kids-bricks', 'kids-yarn'],
] as const)('feathers the %s edge into %s with its own small scenery', (kind, neighbor, feature) => {
  const [left] = grid(kind, -1, 0, 1, 1)
  const [right] = grid(neighbor, 0, 0, 1, 1)
  if (!left || !right) throw new Error('Expected an adjacent brush cell')
  const boundary = zoneBoundary(zoneCellIndex([left, right]), left)
  const item = { kind, feature, x: -3, y: 16, size: 30, angle: 0, phase: .92, variant: 1 }
  const blended = featherZoneFringe(item, left, boundary.shared)
  expect(blended.x).toBeGreaterThan(0)
  expect(blended.x - item.x).toBeLessThanOrEqual(ZONE_FRINGE_REACH)
  expect(blended.y).toBe(item.y)
  expect(blended.size).toBeLessThan(item.size)
  expect(blended.kind).toBe(kind)
  expect(featherZoneFringe(item, left, zoneBoundary(zoneCellIndex([left]), left).shared)).toBe(item)
  const landmark: ZoneItem = { ...item, feature: 'farmstead' }
  expect(featherZoneFringe(landmark, left, boundary.shared)).toBe(landmark)
})

it('composes boulders and stones, respects density, and limits the reach of a cell edit', () => {
  const cells = grid('rocky', -10, -10, 20, 20)
  const baseline = planZones(cells, empty, [], [])
  const light = planZones(cells.map(cell => ({ ...cell, density: 20 })), empty, [], [])
  expect(features(baseline)).toEqual(['boulder', 'outcrop', 'stones'])
  expect(light.length).toBeLessThan(baseline.length / 2)
  expect(new Set(baseline.filter(item => item.feature === 'boulder').map(item => Math.round(item.size))).size).toBeGreaterThan(30)
  const edited = planZones(cells.map(cell => cell.x === 0 && cell.y === 0 ? { ...cell, seed: 19, kind: 'forest' } : cell), empty, [], [])
  expect(edited).not.toEqual(baseline)
  const beyondLocal = (item: ZoneItem) => distance(item, { x: 16, y: 16 }) > 150
  expect(edited.filter(beyondLocal)).toEqual(baseline.filter(beyondLocal))
})

it('keeps scenery footprints clear of the main road and alternate arm', () => {
  const geometry = buildTrackGeometry(splitStage())
  const arm = geometry.path.splits?.[0]?.path
  if (!arm) throw new Error('Missing test branch')
  const cells = grid('forest', -6, -10, 32, 29)
  const baseline = planZones(cells, empty, [], [])
  const cleared = planZones(cells, geometry, [], [])
  expect(cleared.length).toBeLessThan(baseline.length)
  const points = [...geometry.path.points, ...arm.points]
  for (const item of cleared) {
    const radius = ROAD_GEOMETRY.edgeWidth / 2 + item.size * Math.SQRT1_2
    expect(points.every(point => distance(point, item) >= radius)).toBe(true)
  }
})

it('leaves authored tree and prop artwork clear, including scaled objects', () => {
  const cells = grid('rocky', -10, -10, 20, 20)
  const trees = [{ x: 0, y: 0, scale: 1.5 }]
  const props = [{ x: 135, y: 115, kind: 'grass-log', scale: 1.5 }]
  const protectedItems = planZones(cells, empty, trees, props)
  expect(protectedItems.length).toBeLessThan(planZones(cells, empty, [], []).length)
  expect(protectedItems.every(item => distance(item, { x: 0, y: 0 }) > 131 + item.size * Math.SQRT1_2)).toBe(true)
  expect(protectedItems.every(item => distance(item, { x: 135, y: 115 }) > 91 + item.size * Math.SQRT1_2)).toBe(true)
})

it('anchors reeds to the shoreline and lilies in actual water', () => {
  const cells = grid('wetlands', -9, -9, 18, 18)
  const pond = buildTrackGeometry({ points: [], terrain: { cellSize: ZONE_CELL_SIZE,
    cells: grid('wetlands', -5, -5, 10, 10).map(({ x, y }) => ({ column: x, row: y, kind: 'water' })),
  } })
  const surface = pond.path.terrainSurface
  const items = planZones(cells, pond, [], [])
  expect(planZones(cells, empty, [], [])).toEqual([])
  expect(features(items)).toEqual(['lilies', 'reeds'])
  for (const item of items) {
    if (item.feature === 'reeds') {
      expect(Math.min(Math.abs(Math.abs(item.x) - 160), Math.abs(Math.abs(item.y) - 160))).toBeLessThan(17)
    } else {
      expect(surface.materialAt(item)).toBe('water')
      expect(surface.materialAt({ x: item.x + item.size / 2, y: item.y })).toBe('water')
      expect(surface.materialAt({ x: item.x - item.size / 2, y: item.y })).toBe('water')
    }
  }
})

it('spaces crowd groups on both verges and turns them toward the nearest road', () => {
  const cells = grid('spectators', -24, -9, 48, 18)
  const items = planZones(cells, straight, [], [])
  expect(planZones(cells, empty, [], [])).toEqual([])
  expect(items.some(item => item.y > 0)).toBe(true)
  expect(items.some(item => item.y < 0)).toBe(true)
  for (const [index, crowd] of items.entries()) {
    expect(crowd.feature).toBe('crowd')
    expect(Math.abs(crowd.y)).toBeLessThanOrEqual(116)
    expect(Math.abs(crowd.y)).toBeGreaterThan(ROAD_GEOMETRY.edgeWidth / 2 + crowd.size * 0.44)
    expect(Math.cos(crowd.angle)).toBeCloseTo(Math.sign(crowd.y))
    expect(items.slice(index + 1).every(other => distance(crowd, other) > (crowd.size + other.size) / 2)).toBe(true)
  }
})

it('grows roomy crowds to the cap without moving the original painted artwork', () => {
  const rock = grid('rocky', 2, 5, 1, 1)
  const groups = [...grid('spectators', -3, 3, 1, 1), ...grid('spectators', 2, 3, 1, 1)]
  const items = planZones([...groups, ...rock], straight, [], [])
  // The original Meadow planner placed two groups and one boulder in this three-cell fixture.
  expect(items).toHaveLength(3)
  const baselineCrowds = [
    { x: 68.2842, y: 98.5566, size: 76.4257 },
    { x: -73.6272, y: 106.3651, size: 60.6185 },
  ]
  expect(items.filter(item => item.feature === 'crowd')).toMatchObject(baselineCrowds.map(({ x, y, size }) => ({
    x: expect.closeTo(x, 3), y: expect.closeTo(y, 3), size: expect.closeTo(size * CROWD_GROWTH_LIMIT, 3),
    kind: 'spectators', feature: 'crowd', variant: 2, angle: expect.closeTo(0),
  })))
  const neighbors = items.filter(item => item.feature !== 'crowd')
  expect(neighbors).toMatchObject([{
    kind: 'rocky', feature: 'boulder', x: expect.closeTo(82.8266, 3), y: expect.closeTo(180.4991, 3),
    size: expect.closeTo(60.1784, 3), variant: 2,
  }])
  expect(neighbors).toEqual(planZones(rock, straight, [], []))
})

it('fits nearby groups inside their available spacing without losing either anchor', () => {
  const firstCell = grid('spectators', -5, 3, 1, 1)
  const secondCell = grid('spectators', -2, 3, 1, 1)
  const isolated = [
    requireFixture(planZones(firstCell, straight, [], [])[0]),
    requireFixture(planZones(secondCell, straight, [], [])[0]),
  ].sort((a, b) => a.y - b.y)
  const paired = planZones([...firstCell, ...secondCell], straight, [], [])
  expect(paired.map(({ x, y }) => ({ x, y }))).toEqual(isolated.map(({ x, y }) => ({ x, y })))
  const first = requireFixture(paired[0])
  const second = requireFixture(paired[1])
  const gap = distance(first, second)
  expect(gap).toBeLessThan(isolated.reduce((total, item) => total + item.size, 0) * CROWD_SPACING_RATIO)
  expect(gap).toBeCloseTo((first.size + second.size) * CROWD_SPACING_RATIO, 6)
})

it('keeps enlarged groups clear of the main road and the bend on a split arm', () => {
  const geometry = buildTrackGeometry(splitStage())
  const arm = requireFixture(geometry.path.splits?.[0]?.path)
  const mainDistance = zoneRoadLookup({ ...geometry.path, splits: [] })
  const armDistance = zoneRoadLookup(arm)
  const groups = planZones(grid('spectators', 9, -9, 26, 14), geometry, [], [])
  const samples = groups.map(group => ({ group, main: mainDistance(group).distance, split: armDistance(group).distance }))
  expect(samples.some(({ main, split }) => main < split)).toBe(true)
  expect(samples.some(({ main, split }) => split < main)).toBe(true)
  expect(samples.some(({ group }) => group.size > 80)).toBe(true)
  for (const { group, main, split } of samples) {
    const nearest = Math.min(main, split)
    const clearance = ZONE_ROAD_CLEARANCE + group.size * CROWD_ROAD_FOOTPRINT_RATIO
    expect(nearest + 0.000_001).toBeGreaterThanOrEqual(clearance)
    expect(nearest).toBeLessThanOrEqual(CROWD_ROAD_LIMIT)
  }
})

it('keeps the same group at its original size when water or a scaled prop stops growth', () => {
  const cell = grid('spectators', 2, 3, 1, 1)
  const open = requireFixture(planZones(cell, straight, [], [])[0])
  const pond = buildTrackGeometry({ ...straightRoad, terrain: {
    ...dry, cells: [{ column: 0, row: 4, kind: 'water' }],
  } })
  const prop = { x: 198, y: 99, kind: 'grass-log', scale: 1.5 }
  // Both obstacles clear the original footprint but intersect its full growth.
  const original = { ...open, size: expect.closeTo(76.4257, 3) }
  expect(open.size).toBeCloseTo(76.4257 * CROWD_GROWTH_LIMIT, 3)
  expect(planZones(cell, pond, [], [])).toEqual([original])
  expect(planZones(cell, straight, [], [prop])).toEqual([original])
})

it('bounds the work and position even with widely separated cells at the coordinate limit', () => {
  const limit = ZONE_WORLD_LIMIT / ZONE_CELL_SIZE
  const nearby = buildTrackGeometry({ routeKind: 'point-to-point', terrain: dry, points: [
    { x: -ZONE_WORLD_LIMIT, y: 96, surface: 'street' }, { x: -ZONE_WORLD_LIMIT + 2048, y: 96, surface: 'street' },
  ] })
  const width = 32
  const cells = grid('rocky', -limit, -16, width, Math.ceil(MAX_ZONE_CELLS / width)).slice(0, MAX_ZONE_CELLS)
  const wide = cells.map(cell => ({ ...cell, x: cell.y % 2 ? limit - 1 - 2 * (cell.x + limit) : cell.x }))
  const items = planZones([...wide, ...grid('rocky', 0, 0, 32, 32)], nearby, [], [])
  expect(wide).toHaveLength(MAX_ZONE_CELLS)
  expect(items.length).toBeGreaterThan(0)
  expect(items.length).toBeLessThanOrEqual(MAX_ZONE_CELLS * 2)
  expect(items.every(item => Math.abs(item.x) <= ZONE_WORLD_LIMIT && Math.abs(item.x) > ZONE_WORLD_LIMIT - 2048)).toBe(true)
  expect(items.filter(item => item.x < 0).every(item => Math.abs(item.y - 96) > ROAD_GEOMETRY.edgeWidth / 2)).toBe(true)
})

it('keeps open water sparser than equal areas close to the shore', () => {
  const pond = buildTrackGeometry({ points: [], terrain: { cellSize: ZONE_CELL_SIZE,
    cells: grid('wetlands', 0, 0, 36, 36).map(({ x, y }) => ({ column: x, row: y, kind: 'water' })),
  } })
  const beach = grid('wetlands', 1, 4, 2, 28)
  const centre = grid('wetlands', 14, 4, 2, 28)
  const shorePlants = planZones(beach, pond, [], []).filter(item => item.feature === 'lilies')
  const openPlants = planZones(centre, pond, [], []).filter(item => item.feature === 'lilies')
  expect(shorePlants.length).toBeGreaterThan(10)
  expect(openPlants.length).toBeGreaterThan(0)
  expect(openPlants.length).toBeLessThan(shorePlants.length / 2)
})

function indices(count: number): Set<number> {
  return new Set(Array.from({ length: count }, (_, i) => i))
}

it.each([
  ['city-old-town', 'old-town-block', ['old-town-block', 'shrub', 'tree']],
  ['city-downtown', 'downtown-block', ['downtown-block', 'shrub', 'tree']],
  ['city-industrial', 'freight-block', ['freight-block', 'shrub']],
  ['city-park', undefined, ['city-bench', 'flowers', 'shrub', 'tree']],
] as const)('composes %s with its full catalog and density-dependent visual coverage', (kind, blockFeature, expected) => {
  const cells = grid(kind, -16, -16, 32, 32)
  const items = planZones(cells, empty, [], [], 'cityscape')
  expect(features(items)).toEqual(expected)
  expect(planZones(cells.toReversed(), empty, [], [], 'cityscape')).toEqual(items)
  const feature = blockFeature ?? 'city-bench'
  const painted = blockFeature ? items.filter(item => item.feature === feature) : collectDetails(cells, feature, empty)
  const styles = blockFeature ? DISTRICT_COUNTS[blockFeature] : 4
  expect(new Set(painted.map(item => item.variant))).toEqual(indices(styles))
  expect(new Set(painted.map(item => item.finish))).toEqual(indices(DISTRICT_FINISHES))
  expect(items.filter(item => item.feature !== feature).every(item => item.finish === undefined)).toBe(true)
  // Large architecture can displace a few tiny furnishings. Density measures occupied visual area.
  const sparse = planZones(cells.map(cell => ({ ...cell, density: 20 })), empty, [], [], 'cityscape')
  const area = (plan: readonly ZoneItem[]) => plan.reduce((total, item) => total + item.size ** 2, 0)
  expect(area(sparse)).toBeLessThan(area(items))
  const props = items.filter(item => item.feature === 'city-bench' || item.feature === blockFeature)
  expect(props.every(item => {
    const { x, y } = cellOf(item)
    return Math.abs(item.x - (x + .5) * ZONE_CELL_SIZE) < 1.51 && Math.abs(item.y - (y + .5) * ZONE_CELL_SIZE) < 1.51
  })).toBe(true)
})

it.each([
  ['city-old-town', 'old-town-block'], ['city-downtown', 'downtown-block'], ['city-industrial', 'freight-block'],
] as const)('uses the full %s catalog even for scattered low-density back-grid lots', (kind, feature) => {
  const cells = Array.from({ length: 256 }, (_, i) => ({
    x: (i % 16 - 8) * 8, y: (Math.floor(i / 16) - 8) * 8, kind, seed: 73, density: 35,
  }))
  const blocks = planZones(cells, empty, [], [], 'cityscape').filter(item => item.feature === feature)
  expect(new Set(blocks.map(item => item.variant))).toEqual(indices(DISTRICT_COUNTS[feature]))
  expect(new Set(blocks.map(item => item.finish))).toEqual(indices(DISTRICT_FINISHES))
  expect(planZones(cells.toReversed(), empty, [], [], 'cityscape').filter(item => item.feature === feature)).toEqual(blocks)
})

it('shares roof finishes more often among close neighbors than across a district', () => {
  const cells = grid('city-old-town', -24, -24, 48, 48)
  const blocks = planZones(cells, empty, [], [], 'cityscape').filter(item => item.feature === 'old-town-block')
  const pairs = blocks.flatMap((a, i) => blocks.slice(i + 1).map(b => ({
    gap: distance(a, b), sameFinish: a.finish === b.finish,
  })))
  const share = (group: typeof pairs) => group.filter(pair => pair.sameFinish).length / group.length
  const neighborShare = share(pairs.filter(pair => pair.gap < 160))
  const distantShare = share(pairs.filter(pair => pair.gap > 512))
  expect(neighborShare).toBeGreaterThan(distantShare + .05)
  expect(neighborShare).toBeLessThan(.5)
})

it('aligns street blocks to road frontages and keeps each lot style stable', () => {
  const cells = grid('city-old-town', -16, -16, 32, 32)
  const blocks = planZones(cells, straight, [], [], 'cityscape').filter(item => item.feature === 'old-town-block')
  expect(blocks.length).toBeGreaterThan(0)
  const road = zoneRoadLookup(straight.path)
  for (const block of blocks) {
    const sample = road(block)
    if (!Number.isFinite(sample.distance)) continue
    expect(block.angle).toBeCloseTo(Math.atan2(sample.gradient.x, -sample.gradient.y), 6)
  }
  const repainted = planZones(cells.toReversed().map(cell => ({ ...cell, density: 60 })), straight, [], [], 'cityscape')
    .filter(item => item.feature === 'old-town-block')
  const originalStyles = new Map(blocks.map(({ x, y, variant, finish }) => [`${x}:${y}`, [variant, finish]]))
  const retained = repainted.filter(item => originalStyles.has(`${item.x}:${item.y}`))
  expect(retained.length).toBeGreaterThan(0)
  expect(retained.map(({ x, y }) => originalStyles.get(`${x}:${y}`))).toEqual(retained.map(({ variant, finish }) => [variant, finish]))
})

it('clears roads, shorelines and manual city footprints without erasing the underlying authored cells', () => {
  const cells = grid('city-downtown', -14, -14, 28, 28)
  const pond = buildTrackGeometry({
    ...straightRoad, terrain: {
      ...dry, cells: grid('city-downtown', -8, 6, 16, 6).map(({ x, y }) => ({ column: x, row: y, kind: 'water' })),
    },
  })
  const base = planZones(cells, pond, [], [], 'cityscape')
  const manual = { x: 90, y: -140, kind: 'city-building', scale: 1.5 }
  const protectedItems = planZones(cells, pond, [], [manual], 'cityscape')
  const manualRadius = 58 * manual.scale
  expect(protectedItems).not.toEqual(base)
  const outside = (item: ZoneItem) => distance(item, manual) > 280
  // The manual prop changes which lot survives near the edge. The existing
  // lot on the same back street gains a join without moving or changing style.
  const blockAt = (item: ZoneItem, column: number) => {
    const { x, y } = cellOf(item)
    return item.feature === 'downtown-block' && x === column && y === -8
  }
  const gridEnd = requireFixture(base.find(item => blockAt(item, 12)))
  const newNeighbor = requireFixture(protectedItems.find(item => blockAt(item, 8)))
  expect(outside(gridEnd)).toBe(true)
  expect(gridEnd.frontage?.leftNeighbor).toBeUndefined()
  expect(newNeighbor.frontage?.rightNeighbor).toBe('downtown-block')
  const expected = base.filter(outside).map(item => item === gridEnd
    ? { ...item, frontage: { ...item.frontage, leftNeighbor: 'downtown-block' } }
    : item)
  expect(protectedItems.filter(outside)).toEqual(expected)
  expect(protectedItems.every(item => distance(item, manual) >= manualRadius + item.size * Math.SQRT1_2)).toBe(true)
  expect(protectedItems.every(item => pond.path.terrainSurface.materialAt(item) !== 'water')).toBe(true)
  expect(protectedItems.every(item => Math.abs(item.y) >= ZONE_ROAD_CLEARANCE + item.size * Math.SQRT1_2)).toBe(true)
  expect(planZones(cells, pond, [], [], 'cityscape')).toEqual(base)
})

// Trees and spectators have priority, so a painted strip may fit just one detail.
function collectDetails(cells: ZoneCell[], feature: ZoneItem['feature'], geometry: typeof straight) {
  return Array.from({ length: 16 }, (_, seed) =>
    planZones(cells.map(cell => ({ ...cell, seed, density: 42 })), geometry, [], [], 'cityscape')
      .filter(item => item.feature === feature)).flat()
}

it('adds only static hospitality accents to road-facing city crowds', () => {
  const cells = grid('spectators', -24, -9, 48, 18)
  const items = planZones(cells, straight, [], [], 'cityscape')
  expect(features(items)).toEqual(['city-festival', 'crowd'])
  const tents = collectDetails(cells, 'city-festival', straight)
  expect(new Set(tents.map(item => item.variant))).toEqual(indices(4))
  expect(new Set(tents.map(item => item.finish))).toEqual(indices(DISTRICT_FINISHES))
  expect(items.filter(item => item.feature === 'crowd').every(item => item.finish === undefined)).toBe(true)
  expect(items.every(item => Math.abs(item.y) <= CROWD_ROAD_LIMIT)).toBe(true)
  expect(planZones(cells, empty, [], [], 'cityscape')).toEqual([])
  expect(planZones(cells, straight, [], []).every(item => item.feature === 'crowd')).toBe(true)
})


it('lets low Meadow growth remain underneath manual canopies while clearing trunks and preserving distant features', () => {
  const cells = grid('forest', -12, -12, 24, 24)
  const tree = { x: 0, y: 0, scale: 1.5 }
  const baseline = planZones(cells, empty, [], [])
  const overlaid = planZones(cells, empty, [tree], [])
  const groundcover = overlaid.filter(item => item.feature === 'flowers' || item.feature === 'shrub')
  const beneathCanopy = groundcover.filter(item => distance(item, tree) < 124 * Math.SQRT1_2 * tree.scale)
  expect(beneathCanopy.length).toBeGreaterThan(0)
  expect(groundcover.every(item => distance(item, tree) >= 124 * .13 * tree.scale + item.size * Math.SQRT1_2)).toBe(true)
  const outside = (item: ZoneItem) => distance(item, tree) > 300
  expect(overlaid.filter(outside)).toEqual(baseline.filter(outside))
  expect(planZones(cells, empty, [], [])).toEqual(baseline)
})

it('preserves full placement order, constraints and spectator growth across signed chunk windows', () => {
  const forest = grid('forest', -32, -20, 64, 12)
  const spectators = grid('spectators', -32, 2, 64, 2)
  const rocks = grid('rocky', -32, 5, 64, 12)
  const cells = [...spectators, ...forest, ...rocks].slice(0, MAX_ZONE_CELLS).toReversed()
  const trees = [{ x: -256, y: -270, scale: 1.5 }]
  const props = [{ x: 260, y: 256, kind: 'grass-log', scale: 1.5 }]
  const full = planZones(cells, straight, trees, props)
  const local = createZonePlacement(cells, straight, trees, props)
  for (const left of [-512, -256, 0, 256]) {
    for (const top of [-512, -256, 0, 256]) {
      const bounds = { left, top, right: left + 256, bottom: top + 256 }
      expect(local.itemsIn(bounds)).toEqual(full.filter(({ x, y }) =>
        x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom))
    }
  }
})

it.each([
  ['desert', 'desert-strip', 'casino'],
  ['cityscape', 'city-downtown', 'downtown-block'],
] as const)('resumes %s placement in the same paint order for whole and bounded requests', (environment, kind, feature) => {
  const cells = grid(kind, -24, -10, 48, 24)
  const placement = createZonePlacement(cells, straight, [], [], environment)
  const bounds = { left: -512, top: -384, right: 512, bottom: 512 }
  for (const window of [undefined, bounds]) {
    const work = placement.steps(window)
    let step = work.next()
    expect(step.done).toBe(false)
    while (!step.done) step = work.next()
    expect(step.value.some(item => item.feature === feature)).toBe(true)
    expect(step.value).toEqual(window ? placement.itemsIn(window) : placement.all())
  }
})

it('can cancel after a partial cell scan and then plan the same painted layer again', () => {
  const cells = grid('rocky', -12, -12, 24, 24)
  const terrain = empty.path.terrainSurface
  const materialAt = vi.fn(terrain.materialAt)
  const measured = { ...empty, path: { ...empty.path, terrainSurface: { ...terrain, materialAt } } }
  const placement = createZonePlacement(cells, measured, [], [])
  const work = placement.steps()
  expect(work.next().done).toBe(false)
  const partialProbes = materialAt.mock.calls.length
  expect(partialProbes).toBeGreaterThan(0)
  work.return([])
  expect(work.next().done).toBe(true)
  expect(materialAt).toHaveBeenCalledTimes(partialProbes)

  materialAt.mockClear()
  expect(placement.all()).toEqual(planZones(cells, empty, [], []))
  expect(materialAt.mock.calls.length).toBeGreaterThan(partialProbes)
})

it('keeps placement work local when faraway painted cells fill the budget', () => {
  const near = grid('rocky', -4, -4, 8, 8)
  const remote = grid('dark-forest', 10_000, 10_000, 1, MAX_ZONE_CELLS - near.length)
  const bounds = { left: -128, right: 128, top: -128, bottom: 128 }
  const terrain = empty.path.terrainSurface
  const materialAt = vi.fn(terrain.materialAt)
  const measured = { ...empty, path: { ...empty.path, terrainSurface: { ...terrain, materialAt } } }
  const local = createZonePlacement([...remote, ...near], measured, [], [])
  const expected = planZones(near, measured, [], [])
  const nearOnlyProbes = materialAt.mock.calls.length
  materialAt.mockClear()
  expect(local.itemsIn(bounds)).toEqual(expected)
  expect(nearOnlyProbes).toBeGreaterThan(0)
  expect(materialAt).toHaveBeenCalledTimes(nearOnlyProbes)
})

it('keeps downtown buildings, park scenery and street festivals identical across city tile edges', () => {
  const spectators = grid('spectators', -24, -4, 48, 8)
  const downtown = grid('city-downtown', -24, 6, 48, 8)
  const park = grid('city-park', -24, -12, 48, 4)
  const cells = [...spectators, ...downtown, ...park].toReversed()
  const props = [{ x: 256, y: 256, kind: 'city-building', scale: 1.5 }]
  const placement = createZonePlacement(cells, straight, [], props, 'cityscape')
  const full = placement.all()
  expect(features(full)).toEqual(expect.arrayContaining(['downtown-block', 'city-festival', 'crowd', 'city-bench']))
  for (const left of [-512, -256, 0, 256]) {
    for (const top of [-384, 0, 256]) {
      const bounds = { left, top, right: left + 256, bottom: top + 256 }
      expect(placement.itemsIn(bounds)).toEqual(full.filter(({ x, y }) =>
        x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom))
    }
  }
})

it('rejects zones from other themes while allowing shared spectators', () => {
  const forest = grid('forest', -8, 2, 16, 6)
  const park = grid('city-park', -8, 2, 16, 6)
  const fans = grid('spectators', -8, 2, 16, 6)
  expect(planZones(forest, straight, [], [], 'grass').length).toBeGreaterThan(0)
  expect(planZones(park, straight, [], [], 'cityscape').length).toBeGreaterThan(0)
  expect(planZones(fans, straight, [], [], 'grass').length).toBeGreaterThan(0)
  for (const [id, cells] of [['grass', park], ['cityscape', forest], ['desert', park], ['kids-room', forest]] as const) {
    const placement = createZonePlacement(cells, straight, [], [], id)
    expect(placement.all(), id).toHaveLength(0)
    expect(placement.itemsIn({ left: -256, top: 64, right: 256, bottom: 256 }), id).toHaveLength(0)
  }
})

it.each([
  ['kids-laundry', ['kids-sock', 'kids-yarn', 'wash-station']],
  ['kids-cozy', ['kids-pillow', 'kids-teddy', 'kids-yarn', 'blanket-fort']],
  ['kids-bricks', ['kids-blocks', 'kids-bricks', 'brick-tower']],
  ['kids-crafts', ['kids-book', 'kids-crayons', 'art-pad']],
  ['kids-toys', ['kids-blocks', 'kids-dinosaur', 'kids-top', 'toy-depot']],
  ['kids-bedtime', ['kids-book', 'kids-pillow', 'kids-teddy', 'bed-frame']],
] as const)('places the %s toys on land with stable artwork and footprints', (kind, expected) => {
  const cells = grid(kind, -18, -19, 36, 38)
  const items = planZones(cells, straight, [], [], 'kids-room')
  const cutoutCells = cells.filter(cell => cell.x % 4 !== 0 && cell.x % 6 !== 0 && cell.y % 4 !== 0 && cell.y % 6 !== 0)
  const samples = planZones(cutoutCells, straight, [], [], 'kids-room')
  expect(features(samples)).toEqual(expected.toSorted())
  expect(planZones(cells.toReversed(), straight, [], [], 'kids-room')).toEqual(items)
  expect(samples.filter(item => item.feature.startsWith('kids-')).every(item =>
    Math.abs(item.y) >= ZONE_ROAD_CLEARANCE + item.size * .85)).toBe(true)
  expect(samples.filter(item => !item.feature.startsWith('kids-')).every(item =>
    Math.abs(item.y) >= ZONE_ROAD_CLEARANCE + item.size * Math.SQRT1_2)).toBe(true)
  expect(samples.every(item => item.feature !== 'kids-blocks' || item.variant !== 2)).toBe(true)
  if (kind === 'kids-crafts') expect(samples.some(item => item.feature === 'kids-crayons' && item.variant === 3)).toBe(true)
})

it('places compact and large square room landmarks with road frontage and disjoint lots', () => {
  const kinds = ['kids-laundry', 'kids-cozy', 'kids-bricks', 'kids-crafts', 'kids-toys', 'kids-bedtime'] as const
  const compact = kinds.map(kind => planZones(grid(kind, 4, 4, 1, 1), empty, [], [], 'kids-room'))
  const large = kinds.map(kind => planZones(grid(kind, 6, 6, 1, 1), empty, [], [], 'kids-room'))
  const frontage = kinds.map(kind => planZones(grid(kind, -36, -22, 72, 44), straight, [], [], 'kids-room'))
  const landmarkFeatures = ['wash-station', 'blanket-fort', 'brick-tower', 'art-pad', 'toy-depot', 'bed-frame']
  const landmarks = [...compact, ...large].flat().filter(item => landmarkFeatures.includes(item.feature))
  const roadLandmarks = frontage.flatMap(items => items.filter(item => landmarkFeatures.includes(item.feature)))
  expect(new Set(landmarks.map(item => item.feature))).toEqual(new Set([
    'wash-station', 'blanket-fort', 'brick-tower', 'art-pad', 'toy-depot', 'bed-frame',
  ]))
  expect(compact.every(items => items.some(item => item.size >= 115 && item.size <= 120))).toBe(true)
  expect(large.every(items => items.some(item => item.size >= 166 && item.size <= 178))).toBe(true)
  const road = zoneRoadLookup(straight.path)
  for (const item of roadLandmarks) {
    const sample = road(item)
    const roadAngle = Math.atan2(sample.gradient.x, -sample.gradient.y)
    if (Number.isFinite(sample.distance)) expect(Math.sin(item.angle - roadAngle)).toBeCloseTo(0, 6)
    expect(Math.abs(item.y)).toBeGreaterThanOrEqual(ZONE_ROAD_CLEARANCE + item.size * Math.SQRT1_2)
  }
  for (const items of [...compact, ...large, ...frontage]) {
    const blocks = items.filter(item => landmarkFeatures.includes(item.feature))
    for (const [index, item] of blocks.entries()) {
      expect(blocks.slice(index + 1).every(other => !lotsOverlap(item, other))).toBe(true)
    }
  }
})

it('keeps room landmark placements identical in bounded windows and clear of water and manual obstacles', () => {
  const cells = grid('kids-cozy', -24, -18, 48, 36)
  const waterCells = grid('kids-cozy', -7, -4, 14, 8).map(({ x, y }) => ({ column: x, row: y, kind: 'water' as const }))
  const geometry = buildTrackGeometry({ points: [], terrain: { cellSize: ZONE_CELL_SIZE, cells: waterCells } })
  const manual = { x: 310, y: 220, kind: 'kids-dinosaur', scale: 1.5 }
  const placement = createZonePlacement(cells, geometry, [], [manual], 'kids-room')
  const items = placement.all().filter(item => ['blanket-fort', 'kids-teddy', 'kids-pillow'].includes(item.feature))
  expect(items.length).toBeGreaterThan(0)
  expect(items.every(item => geometry.path.terrainSurface.materialAt(item) !== 'water')).toBe(true)
  expect(items.every(item => distance(item, manual) >= 49 * Math.SQRT2 * manual.scale + item.size *
    (item.feature === 'blanket-fort' ? Math.SQRT1_2 : .85))).toBe(true)
  for (const bounds of [
    { left: -384, top: -288, right: 384, bottom: 288 },
    { left: -192, top: -144, right: 192, bottom: 144 },
  ]) {
    expect(placement.itemsIn(bounds)).toEqual(placement.all().filter(({ x, y }) =>
      x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom))
  }
})

it('keeps bedroom artwork clear of spilled juice and large manual toys across placement windows', () => {
  const cells = grid('kids-cozy', -17, -15, 36, 30)
  const terrain = {
    cellSize: ZONE_CELL_SIZE,
    cells: grid('kids-cozy', -5, -3, 10, 6).map(({ x, y }) => ({ column: x, row: y, kind: 'water' as const })),
  }
  const geometry = buildTrackGeometry({ points: [], terrain })
  const dinosaur = { x: 300, y: 0, kind: 'kids-dinosaur', scale: 1.5 }
  const placement = createZonePlacement(cells, geometry, [], [dinosaur], 'kids-room')
  const items = placement.all()
  expect(items.length).toBeLessThan(planZones(cells, geometry, [], [], 'kids-room').length)
  expect(items.every(item => geometry.path.terrainSurface.materialAt(item) !== 'water')).toBe(true)
  expect(items.every(item => distance(item, dinosaur) >= 49 * Math.SQRT2 * dinosaur.scale + item.size *
    (['wash-station', 'blanket-fort', 'brick-tower', 'art-pad', 'toy-depot', 'bed-frame'].includes(item.feature)
      ? Math.SQRT1_2 : .85))).toBe(true)
  const bounds = { left: -380, right: 340, top: -255, bottom: 200 }
  expect(placement.itemsIn(bounds)).toEqual(items.filter(({ x, y }) =>
    x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom))
})

it('places varied plush species and finishes and turns the toy audience toward the road', () => {
  const cells = grid('spectators', -22, -8, 44, 16)
  const items = planZones(cells, straight, [], [], 'kids-room')
  const samples = Array.from({ length: 8 }, (_, seed) => planZones(
    cells.map(cell => ({ ...cell, seed: seed + 1 })), straight, [], [], 'kids-room',
  )).flat()
  expect(planZones(cells, empty, [], [], 'kids-room')).toEqual([])
  expect(features(samples)).toEqual(['kids-dinosaur', 'kids-teddy', 'toy-stand'])
  expect(items.some(item => item.y > 0)).toBe(true)
  expect(items.some(item => item.y < 0)).toBe(true)
  for (const item of items) {
    const footprint = item.feature === 'toy-stand' ? Math.SQRT1_2 : .85
    expect(Math.abs(item.y)).toBeGreaterThanOrEqual(ZONE_ROAD_CLEARANCE + item.size * footprint)
    expect(Math.abs(item.y)).toBeLessThanOrEqual(131)
    if (item.feature !== 'toy-stand') expect(Math.cos(item.angle)).toBeCloseTo(-Math.sign(item.y))
  }
  const stands = items.filter(item => item.feature === 'toy-stand')
  expect(stands.length).toBeGreaterThan(0)
  for (const stand of stands) {
    const road = zoneRoadLookup(straight.path)(stand)
    expect(stand.angle).toBeCloseTo(Math.atan2(road.gradient.x, -road.gradient.y), 6)
  }
  const plush = samples.filter(item => item.feature === 'kids-teddy')
  for (const variant of [0, 1, 2, 3]) {
    expect(new Set(plush.filter(item => item.variant === variant).map(item => item.finish)).size).toBeGreaterThan(1)
  }
})
