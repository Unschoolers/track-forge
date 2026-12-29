import { lotsOverlap } from '@/presentation/environments/desert/lotSpacing'
import { expect, it } from 'vitest'
import { distance } from '@/domain/geometry/math'
import type { TerrainMap } from '@/domain/model'
import { MAX_ZONE_DENSITY, type ZoneCell, ZONE_CELL_SIZE } from '@/domain/track/sceneryZones'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { DESERT_ENVIRONMENT } from '@/presentation/environments/desert'
import { desertVariant } from '@/presentation/environments/desert/catalog'
import { createZonePlacement, planZones, type ZoneItem } from '@/presentation/environments/zonePlacement'
import { ZONE_ROAD_CLEARANCE, zoneRoadLookup } from '@/presentation/environments/zonePlacementConstraints'
import { requireFixture } from '../fixtures/requireFixture'

const terrain: TerrainMap = { cellSize: ZONE_CELL_SIZE, cells: [] }
const boulevard = buildTrackGeometry({
  routeKind: 'point-to-point',
  points: [{ x: -2048, y: 0, surface: 'street' }, { x: 2048, y: 0, surface: 'street' }],
  terrain,
})

function stripCells(firstRow: number, lastRow: number): ZoneCell[] {
  const width = 48
  return Array.from({ length: width * (lastRow - firstRow + 1) }, (_, index) => ({
    x: index % width - width / 2, y: firstRow + Math.floor(index / width),
    kind: 'desert-strip', density: MAX_ZONE_DENSITY, seed: 73,
  }))
}

function casinos(items: readonly ZoneItem[]): ZoneItem[] {
  return items.filter(item => item.feature === 'casino')
}

const wideResort = (item: ZoneItem) => item.size >= 172 && item.size <= 178
const narrowResort = (item: ZoneItem) => item.size >= 95 && item.size <= 98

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

it('places smaller road-facing casinos when the stroke reaches only the narrow front rows', () => {
  const cells = [...stripCells(-4, -4), ...stripCells(3, 3)]
  const lots = casinos(planZones(cells, boulevard, [], [], 'desert'))
  expect(new Set(lots.map(item => Math.sign(item.y)))).toEqual(new Set([-1, 1]))
  for (const lot of lots) {
    expect(narrowResort(lot)).toBe(true)
    expect(Math.abs(lot.y)).toBeCloseTo(125)
    expect(Math.cos(lot.angle)).toBeCloseTo(-Math.sign(lot.y))
  }
})

it('clears the opposing road in a tight boulevard corridor while retaining smaller frontage', () => {
  const returnRoad = buildTrackGeometry({
    routeKind: 'point-to-point',
    terrain,
    points: [
      { x: -2048, y: 0, surface: 'street' },
      { x: 900, y: 0, surface: 'street' },
      { x: 1220, y: 170, surface: 'street' },
      { x: 900, y: 340, surface: 'street' },
      { x: -2048, y: 340, surface: 'street' },
    ],
  })
  const lots = casinos(planZones(stripCells(-8, 17), returnRoad, [], [], 'desert'))
  const inside = lots.filter(item => Math.abs(item.x) < 512 && item.y > 0 && item.y < 340)
  expect(inside.length).toBeGreaterThan(0)
  expect(inside.every(narrowResort)).toBe(true)
  expect(lots.some(wideResort)).toBe(true)
  const sample = zoneRoadLookup(returnRoad.path)
  for (const lot of lots) expect(sample(lot).distance).toBeGreaterThanOrEqual(ZONE_ROAD_CLEARANCE + lot.size * Math.SQRT1_2)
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
