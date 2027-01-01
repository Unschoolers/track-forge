import { expect, it } from 'vitest'
import { EMPTY_TERRAIN, paintTerrain } from '@/domain/terrain/terrainField'
import { compileTerrainSurface } from '@/domain/terrain/terrainSurface'
import { castReach } from '@/presentation/environments/desert/relief'
import { ROAD_GEOMETRY } from '@/domain/config'
import { distance } from '@/domain/geometry/math'
import type { TerrainMap } from '@/domain/model'
import { MAX_ZONE_DENSITY, type ZoneCell, ZONE_CELL_SIZE } from '@/domain/track/sceneryZones'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { DESERT_ENVIRONMENT } from '@/presentation/environments/desert'
import { desertVariant } from '@/presentation/environments/desert/catalog'
import { lotsOverlap } from '@/presentation/environments/desert/lotSpacing'
import { CURB_ACCESS } from '@/presentation/environments/zoneItem'
import { createZonePlacement, planZones, type ZoneItem } from '@/presentation/environments/zonePlacement'
import { ZONE_ROAD_CLEARANCE, zoneRoadLookup } from '@/presentation/environments/zonePlacementConstraints'
import { requireFixture } from '../fixtures/requireFixture'

const terrain: TerrainMap = { cellSize: ZONE_CELL_SIZE, cells: [] }
const boulevard = buildTrackGeometry({
  routeKind: 'point-to-point',
  points: [{ x: -2048, y: 0, surface: 'street' }, { x: 2048, y: 0, surface: 'street' }],
  terrain,
})

function stripCells(firstRow: number, lastRow: number, kind: ZoneCell['kind'] = 'desert-strip'): ZoneCell[] {
  const width = 48
  return Array.from({ length: width * (lastRow - firstRow + 1) }, (_, index) => ({
    x: index % width - width / 2, y: firstRow + Math.floor(index / width),
    kind, density: MAX_ZONE_DENSITY, seed: 73,
  }))
}

function casinos(items: readonly ZoneItem[]): ZoneItem[] {
  return items.filter(item => item.feature === 'casino')
}

const wideResort = (item: ZoneItem) => item.size >= 172 && item.size <= 178

it('fills both sides of a broad Casino Strip with wide resorts and preserves tile-window placement', () => {
  const cells = stripCells(-8, 7)
  const placement = createZonePlacement(cells, boulevard, [], [], 'desert')
  const full = placement.all()
  const front = casinos(full).filter(item => Math.abs(item.y) < 210)
  expect(new Set(front.map(item => Math.sign(item.y)))).toEqual(new Set([-1, 1]))
  expect(front.every(wideResort)).toBe(true)
  expect(front.length).toBeGreaterThan(8)
  expect(planZones(cells.toReversed(), boulevard, [], [], 'desert')).toEqual(full)

  const bounds = { left: -256, right: 256, top: -256, bottom: 256 }
  const visible = placement.itemsIn(bounds)
  expect(casinos(visible).some(wideResort)).toBe(true)
  expect(visible).toEqual(full.filter(({ x, y }) => Math.abs(x) <= 256 && Math.abs(y) <= 256))
})

it.each([
  ['desert-route', 'roadhouse'],
  ['desert-area', 'hangar'],
  ['desert-ghost', 'frontier'],
] as const)('gives %s wide road-facing lots with curb access', (kind, feature) => {
  const cells = stripCells(-8, 7, kind)
  const placement = createZonePlacement(cells, boulevard, [], [], 'desert')
  const bounds = { left: -320, right: 320, top: -210, bottom: 210 }
  const visible = placement.itemsIn(bounds)
  const full = placement.all()
  const lots = full.filter(item => item.feature === feature && Math.abs(item.y) > 150 && Math.abs(item.y) < 210)

  expect(lots.length).toBeGreaterThan(8)
  expect(new Set(lots.map(item => Math.sign(item.y)))).toEqual(new Set([-1, 1]))
  for (const lot of lots) {
    expect(lot.size).toBeGreaterThanOrEqual(166)
    expect(lot.size).toBeLessThanOrEqual(177)
    expect(lot.curbAccess).toBeGreaterThan(CURB_ACCESS.maxDepth)
    expect(requireFixture(lot.curbAccess) * lot.size / CURB_ACCESS.unit).toBeCloseTo(Math.abs(lot.y) - ROAD_GEOMETRY.edgeWidth / 2 + CURB_ACCESS.overlap)
    expect(Math.cos(lot.angle)).toBeCloseTo(-Math.sign(lot.y))
  }
  expect(visible.some(item => item.feature === feature)).toBe(true)
  expect(visible).toEqual(full.filter(({ x, y }) => Math.abs(x) <= 320 && Math.abs(y) <= 210))
  expect(planZones(cells.toReversed(), boulevard, [], [], 'desert')).toEqual(full)
})

it.each(['desert-canyon', 'desert-oasis'] as const)('links %s across tile edges without changing placement', kind => {
  const cells = stripCells(-8, 7, kind)
  const placement = createZonePlacement(cells, boulevard, [], [], 'desert')
  const bounds = { left: -256, right: 256, top: -256, bottom: 256 }
  const local = placement.itemsIn(bounds)
  const full = placement.all()
  const links = local.flatMap(item => item.desertLinks ?? [])
  expect(links.length).toBeGreaterThan(0)
  expect(links.every(({ x, y }) => Math.hypot(x, y) <= 53)).toBe(true)
  expect(local).toEqual(full.filter(({ x, y }) => Math.abs(x) <= 256 && Math.abs(y) <= 256))
  expect(planZones(cells.toReversed(), boulevard, [], [], 'desert')).toEqual(full)
})

it('keeps Desert fans compact and pit crews large enough to read', () => {
  const cells = stripCells(-8, 7, 'spectators')
  const items = planZones(cells, boulevard, [], [], 'desert')
  const crowds = items.filter(item => item.feature === 'crowd')
  const paddocks = items.filter(item => item.feature === 'paddock')

  expect(crowds.length).toBeGreaterThan(0)
  expect(crowds.every(item => item.rally)).toBe(true)
  const largestCrowd = Math.max(...crowds.map(item => item.size))
  expect(largestCrowd).toBeGreaterThan(46)
  expect(largestCrowd).toBeLessThanOrEqual(59)
  expect(paddocks.length).toBeGreaterThan(0)
  expect(paddocks.every(item => item.size >= 123 && item.size <= 153)).toBe(true)
})

it('keeps the full resort size when a narrow stroke reaches a frontage', () => {
  const cells = [...stripCells(-6, -6), ...stripCells(5, 5)]
  const lots = casinos(planZones(cells, boulevard, [], [], 'desert'))
  expect(new Set(lots.map(item => Math.sign(item.y)))).toEqual(new Set([-1, 1]))
  for (const lot of lots) {
    expect(wideResort(lot)).toBe(true)
    expect(Math.abs(lot.y)).toBeCloseTo(182)
    expect(Math.cos(lot.angle)).toBeCloseTo(-Math.sign(lot.y))
  }
  const shoulder = [...stripCells(-4, -4), ...stripCells(3, 3)]
  expect(casinos(planZones(shoulder, boulevard, [], [], 'desert'))).toEqual([])
})

it.each([340, 390])('keeps road clearance and full-scale resorts in a %i-unit boulevard corridor', width => {
  const returnRoad = buildTrackGeometry({
    routeKind: 'point-to-point',
    terrain,
    points: [
      { x: -2048, y: 0, surface: 'street' },
      { x: 900, y: 0, surface: 'street' },
      { x: 1220, y: width / 2, surface: 'street' },
      { x: 900, y: width, surface: 'street' },
      { x: -2048, y: width, surface: 'street' },
    ],
  })
  const lots = casinos(planZones(stripCells(-8, 17), returnRoad, [], [], 'desert'))
  const inside = lots.filter(item => Math.abs(item.x) < 512 && item.y > 0 && item.y < width)
  expect(inside.length > 0).toBe(width === 390)
  expect(lots.some(item => item.y < 0)).toBe(true)
  expect(lots.every(wideResort)).toBe(true)
  const sample = zoneRoadLookup(returnRoad.path)
  for (const [index, lot] of lots.entries()) {
    expect(sample(lot).distance).toBeGreaterThanOrEqual(ZONE_ROAD_CLEARANCE + lot.size * Math.SQRT1_2)
    expect(lots.slice(index + 1).every(other => !lotsOverlap(lot, other))).toBe(true)
  }
})

it('keeps resort footprints apart and clears a scaled manual boulder without moving distant lots', () => {
  const cells = stripCells(-8, 7)
  const baseline = casinos(planZones(cells, boulevard, [], [], 'desert'))
  const original = requireFixture(baseline.find(item => item.y > 0 && Math.abs(item.x) < 120 && wideResort(item)))
  const boulder = { x: original.x, y: original.y + 130, kind: 'desert-boulder', scale: 1.5 } as const
  const radius = requireFixture(DESERT_ENVIRONMENT.scenery[boulder.kind]).radius * boulder.scale * Math.SQRT2
  const lots = casinos(planZones(cells, boulevard, [], [boulder], 'desert'))
  expect(lots).not.toContainEqual(original)
  const oppositeVerge = (lot: ZoneItem) => lot.y < 0
  expect(lots.filter(oppositeVerge)).toEqual(baseline.filter(oppositeVerge))
  for (const [index, lot] of lots.entries()) {
    expect(distance(lot, boulder)).toBeGreaterThanOrEqual(radius + lot.size * Math.SQRT1_2)
    for (const other of lots.slice(index + 1)) {
      expect(distance(lot, other)).toBeGreaterThanOrEqual((lot.size + other.size) * .49)
    }
  }
})

it('reserves the first 9% of Area 51 rolls equally for the abduction and crash', () => {
  const rolls = [0, .045 - Number.EPSILON, .045, .09 - Number.EPSILON, .09, 1 - Number.EPSILON]
  expect(rolls.map(roll => desertVariant('hangar', roll))).toEqual([6, 6, 7, 7, 0, 5])
})

it('reserves the first 9% of Ghost Town rolls for the skeleton and still reaches every ordinary variant', () => {
  const rolls = [0, .09 - Number.EPSILON, .09, .5, 1 - Number.EPSILON]
  expect(rolls.map(roll => desertVariant('frontier', roll))).toEqual([2, 2, 0, 1, 3])
})

it('checks the corners of rotated resorts without rejecting the straight boulevard pitch', () => {
  const a = { x: 0, y: 0, size: 176, angle: 0 }
  const b = { ...a, x: 182 }
  const diagonal = { ...b, angle: Math.PI / 4 }
  expect(lotsOverlap(a, b)).toBe(false)
  expect(lotsOverlap(a, diagonal)).toBe(true)
  expect(lotsOverlap(diagonal, a)).toBe(true)
  // The separation here is visible along the second roof's diagonal only.
  const offset = { ...diagonal, x: 185, y: 185 }
  expect(lotsOverlap(a, offset)).toBe(false)
  expect(lotsOverlap(offset, a)).toBe(false)
})

it('casts taller mesa shelves and shortens the same shadow uphill without lifting a roof on flat plateaus', () => {
  const cells = Array.from({ length: 64 }, (_, i) => ({ column: i % 8, row: Math.floor(i / 8) }))
  const one = paintTerrain(EMPTY_TERRAIN, cells, 'hill')
  const two = paintTerrain(one, cells.filter(({ column }) => column >= 3), 'hill2')
  const terrain = compileTerrainSurface(two, [])
  const mesa: ZoneItem = { x: 48, y: 128, kind: 'desert-canyon', feature: 'mesa', size: 100, angle: 0, variant: 0, phase: 0 }
  const low = { ...mesa, x: -64 }
  const high = { ...mesa, x: 160 }
  expect(castReach(low, terrain)).toBeLessThan(castReach(mesa, terrain))
  expect(castReach(mesa, terrain)).toBeLessThan(castReach(high, terrain))
  expect(castReach({ ...mesa, x: 100 }, terrain)).toBeLessThan(castReach(mesa, terrain))
  expect(castReach({ ...high, angle: Math.PI }, terrain)).toBe(castReach(high, terrain))
  expect(castReach({ ...low, feature: 'hangar' }, terrain)).toBe(castReach({ ...high, feature: 'hangar' }, terrain))
})
