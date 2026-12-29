import { expect, it } from 'vitest'
import type { TerrainMap } from '@/domain/model'
import { MAX_ZONE_DENSITY, type ZoneCell, type ZoneKind, ZONE_CELL_HALF_SIZE, ZONE_CELL_SIZE } from '@/domain/track/sceneryZones'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { MIN_FARM_DENSITY } from '@/presentation/environments/meadow/farmsteadPlacement'
import { createReviewedZonePlacement, createZonePlacement, type ZonePlacement, type ZoneRejection } from '@/presentation/environments/zonePlacement'

const dry: TerrainMap = { cellSize: ZONE_CELL_SIZE, cells: [] }
const open = buildTrackGeometry({ points: [], terrain: dry })

function roadAt(y: number) {
  return buildTrackGeometry({
    points: [{ x: -1024, y, surface: 'street' }, { x: 1024, y, surface: 'street' }], routeKind: 'point-to-point',
    terrain: dry,
  })
}

function paint(kind: ZoneKind, left: number, top: number, width: number, height: number): ZoneCell[] {
  return Array.from({ length: width * height }, (_, index) => ({
    x: left + index % width, y: top + Math.floor(index / width), kind, density: MAX_ZONE_DENSITY, seed: 73,
  }))
}

function finish(steps: ReturnType<ZonePlacement['steps']>) {
  let step = steps.next()
  while (!step.done) step = steps.next()
  return step.value
}

it('returns production placements in full and bounded reviews and repeats bounded observations', () => {
  const zones = [
    ...paint('pasture', -10, 5, 20, 8),
    ...paint('spectators', -10, -6, 20, 11),
    ...paint('forest', -15, -14, 20, 7),
  ]
  const geometry = roadAt(0)
  const regular = createZonePlacement(zones, geometry, [], [])
  const events: ZoneRejection[] = []
  const reviewed = createReviewedZonePlacement({ zones, geometry, trees: [], scenery: [], environmentId: 'grass' }, event => events.push(event))
  expect(finish(reviewed.steps())).toEqual(regular.all())
  expect(events).toEqual(expect.arrayContaining([
    expect.objectContaining({ feature: 'crowd', reason: 'road' }),
    expect.objectContaining({ feature: 'crowd', reason: 'distance' }),
    expect.objectContaining({ reason: 'spacing' }),
  ]))

  events.length = 0
  const bounds = { left: -160, top: 130, right: 160, bottom: 300 }
  expect(finish(reviewed.steps(bounds))).toEqual(regular.itemsIn(bounds))
  const first = events.splice(0)
  expect(first).toEqual(expect.arrayContaining([expect.objectContaining({ feature: 'farmstead', reason: 'room' })]))
  expect(first.every(({ x, y }) => x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom)).toBe(true)
  finish(reviewed.steps(bounds))
  expect(events).toEqual(first)
})

it('distinguishes pasture density from room and places a roomy pasture at the threshold', () => {
  const field = paint('pasture', 3, 6, 6, 6)
  const belowThreshold = field.map(cell => ({ ...cell, density: MIN_FARM_DENSITY - 1 }))
  const narrow = field.filter(cell => cell.x === 6)
  const threshold = field.map(cell => ({ ...cell, density: MIN_FARM_DENSITY }))
  const review = (zones: ZoneCell[]) => {
    const reasons = new Set<ZoneRejection['reason']>()
    const placement = createReviewedZonePlacement({ zones, geometry: open, trees: [], scenery: [], environmentId: 'grass' }, event => {
      if (event.feature === 'farmstead') reasons.add(event.reason)
    })
    const farms = placement.all().filter(item => item.feature === 'farmstead')
    return { farms, reasons }
  }
  expect(review(belowThreshold)).toEqual({ farms: [], reasons: new Set(['density']) })
  expect(review(narrow)).toEqual({ farms: [], reasons: new Set(['room']) })
  expect(review(threshold).farms).toHaveLength(1)
})

it('reports road, water and authored obstacle rejections when a farm footprint fits the paint', () => {
  const zones = paint('pasture', 3, 6, 6, 6)
  const flooded = buildTrackGeometry({ points: [], terrain: {
    ...dry, cells: zones.map(({ x, y }) => ({ column: x, row: y, kind: 'water' })),
  } })
  const scenarios = [
    { geometry: roadAt(288), trees: [], scenery: [], reason: 'road' },
    { geometry: flooded, trees: [], scenery: [], reason: 'surface' },
    { geometry: open, trees: [{ x: 192, y: 288, scale: 2 }], scenery: [], reason: 'obstacle' },
    { geometry: open, trees: [], scenery: [{ kind: 'grass-log', x: 192, y: 288, scale: 2 }], reason: 'obstacle' },
  ]
  for (const { geometry, trees, scenery, reason } of scenarios) {
    const events: ZoneRejection[] = []
    const review = createReviewedZonePlacement({ zones, geometry, trees, scenery, environmentId: 'grass' }, event => events.push(event))
    expect(review.all().filter(item => item.feature === 'farmstead')).toEqual([])
    expect(events).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'pasture', feature: 'farmstead', reason })]))
  }
})

it('reports a town grid address skipped for frontage at its world-space cell center', () => {
  const zones = paint('small-town', 0, 0, 2, 1)
  const events: ZoneRejection[] = []
  const review = createReviewedZonePlacement({ zones, geometry: roadAt(0), trees: [], scenery: [], environmentId: 'grass' }, event => events.push(event))
  expect(review.all()).toEqual([])
  expect(events.filter(event => event.reason === 'site')).toEqual([
    { kind: 'small-town', feature: 'cottage', reason: 'site', x: ZONE_CELL_HALF_SIZE, y: ZONE_CELL_HALF_SIZE },
  ])
})
