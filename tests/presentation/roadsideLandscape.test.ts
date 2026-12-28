import { describe, expect, it } from 'vitest'
import { ROAD_GEOMETRY } from '@/domain/config'
import type { RouteKind, Track, TrackPoint, Vector2 } from '@/domain/model'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import type { RoadPath } from '@/domain/track/roadPathTypes'
import { sceneryRotation, sceneryScale, TREE_SIZE } from '@/domain/track/sceneryTransform'
import { sceneryKindBelongsToEnvironment, type SceneryProp, type TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { getTrackEnvironment } from '@/presentation/environments'
import { buildRoadsideLandscape } from '@/presentation/environments/roadsideLandscape'
import { landscapeRoadGrid, nearestLandscapeRoad } from '@/presentation/environments/roadsideLandscapeIndex'

function point(x: number, y: number, extra?: Partial<TrackPoint>): TrackPoint {
  return { x, y, surface: 'street', curve: 'corner', ...extra }
}

function geometry(points: readonly TrackPoint[], routeKind: RouteKind = 'point-to-point',
  overrides: Partial<Pick<Track, 'terrain' | 'splits' | 'start'>> = {}) {
  return buildTrackGeometry({ points, routeKind, terrain: EMPTY_TERRAIN, ...overrides })
}

function nearestDistance(point: Vector2, path: RoadPath, onlyStructures = false): number {
  let nearest = Infinity
  const count = path.closed ? path.points.length : path.points.length - 1
  for (let index = 0; index < count; index++) {
    const start = path.points[index]
    const end = path.points[(index + 1) % path.points.length]
    if (!start || !end || (onlyStructures && start.structure === 'surface')) continue
    const dx = end.x - start.x
    const dy = end.y - start.y
    const x = point.x - start.x
    const y = point.y - start.y
    const along = Math.max(0, Math.min(1, (x * dx + y * dy) / (dx * dx + dy * dy)))
    nearest = Math.min(nearest, Math.hypot(x - dx * along, y - dy * along))
  }
  return nearest
}

function artRadius(prop: SceneryProp, environmentId?: TrackEnvironmentId): number {
  const art = getTrackEnvironment(environmentId).scenery[prop.kind]
  if (!art) throw new Error(`Unknown scenery artwork ${prop.kind}`)
  return art.radius * sceneryScale(prop) * Math.SQRT2
}

const environmentIds = ['grass', 'desert', 'cityscape', 'kids-room'] as const satisfies readonly TrackEnvironmentId[]

const straight = [point(0, 0, { id: 'straight' }), point(3_600, 0)]

describe('roadside landscape', () => {
  it.each(environmentIds)('composes repeatable %s groups with clear shoulders and open ground', environmentId => {
    const route = geometry(straight)
    const landscape = buildRoadsideLandscape({ environmentId }, route)
    expect(landscape).toEqual(buildRoadsideLandscape({ environmentId }, geometry(straight)))
    expect(new Set(landscape.map(prop => prop.kind)).size).toBeGreaterThan(1)
    expect(landscape.every(prop => sceneryKindBelongsToEnvironment(prop.kind, environmentId))).toBe(true)
    expect(landscape.every(prop => Math.abs(prop.y) > ROAD_GEOMETRY.edgeWidth / 2 + artRadius(prop, environmentId))).toBe(true)
    const gaps = [-1, 1].flatMap(side => {
      const verge = landscape.filter(prop => Math.sign(prop.y) === side)
      return verge.slice(1).map((prop, index) => prop.x - (verge[index]?.x ?? prop.x))
    })
    expect(Math.max(...gaps)).toBeGreaterThan(350)
  })

  it('places upright city buildings behind their curb-aligned shelters', () => {
    const props = buildRoadsideLandscape({ environmentId: 'cityscape' }, geometry(straight))
    const shelters = props.filter(prop => prop.kind === 'city-bus-stop')
    const buildings = props.filter(prop => prop.kind === 'city-house' || prop.kind === 'city-building')
    expect(buildings.length).toBeGreaterThan(1)
    for (const building of buildings) {
      expect(shelters.some(shelter =>
        Math.sign(shelter.y) === Math.sign(building.y) && Math.abs(building.y) - Math.abs(shelter.y) >= 70 &&
        Math.abs(shelter.x - building.x) < 100)).toBe(true)
    }
    for (const prop of props) expect(prop.facing).toBe(prop.y < 0 ? 'south' : 'north')
    for (const shelter of shelters) expect(Math.cos(sceneryRotation(shelter))).toBeCloseTo(1)
  })

  it('points generated doors and openings at a vertical street in either travel direction', () => {
    const points = [point(0, 0), point(0, 3_600)]
    for (const route of [points, [...points].reverse()]) {
      const props = buildRoadsideLandscape({ environmentId: 'cityscape' }, geometry(route))
      expect(props.some(prop => prop.kind === 'city-bus-stop')).toBe(true)
      for (const prop of props) expect(prop.facing).toBe(prop.x < 0 ? 'east' : 'west')
    }
  })

  it.each(['desert', 'cityscape', 'kids-room'] as const)('adds a clear %s pair in a wide enough infield', environmentId => {
    const circuit = (halfWidth: number, west = -480) => geometry([
      point(480, -halfWidth), point(480, halfWidth),
      point(west, halfWidth), point(west, -halfWidth), point(480, -halfWidth),
    ], 'circuit')
    const inPocket = (prop: SceneryProp) => Math.abs(prop.x) < 100 && Math.abs(prop.y) < 40
    const route = circuit(86)
    const pair = buildRoadsideLandscape({ environmentId }, route).filter(inPocket)
    expect(new Set(pair.map(prop => prop.kind)).size).toBe(2)
    for (const prop of pair) {
      expect(nearestDistance(prop, route.path)).toBeGreaterThan(ROAD_GEOMETRY.edgeWidth / 2 + artRadius(prop, environmentId))
    }
    expect(buildRoadsideLandscape({ environmentId }, circuit(64)).filter(inPocket)).toEqual([])
    expect(buildRoadsideLandscape({ environmentId }, circuit(86, -550)).filter(inPocket)).toEqual(pair)
    const occupied = buildRoadsideLandscape({ environmentId, scenery: pair }, route).filter(inPocket)
    expect(occupied).toEqual([])
  })

  it('puts visible meadow plants around the first drawn hairpin on a phone', () => {
    const controls = Array.from({ length: 25 }, (_, index) => {
      const angle = Math.PI * index / 24
      return point(130 * Math.cos(angle), 47 + 186 * Math.sin(angle), { curve: 'smooth' })
    })
    const scenery = [{ kind: 'grass-shrub' as const, x: 0, y: -5 }]
    for (const direction of [controls, controls.toReversed()]) {
      const route = geometry(direction, 'circuit')
      const visible = buildRoadsideLandscape({ scenery }, route).filter(prop =>
        Math.abs(prop.x) < 176 && prop.y > -154 && prop.y < 218 && prop.kind !== 'grass-boulder')
      expect(visible.length).toBeGreaterThanOrEqual(3)
      expect(visible.some(prop => nearestDistance(prop, route.path) < 115)).toBe(true)
    }
  })

  it.each([
    { environmentId: 'desert', kinds: ['desert-cactus'] },
    { environmentId: 'kids-room', kinds: ['kids-teddy', 'kids-dinosaur', 'kids-blocks'] },
    { environmentId: 'cityscape', kinds: ['city-house', 'city-building', 'city-bus-stop'] },
  ] as const)('keeps upright $environmentId art upright even on a vertical leg', ({ environmentId, kinds }) => {
    const route = geometry([point(0, 0), point(0, 1_800), point(850, 1_800), point(850, 0)])
    const landscape = buildRoadsideLandscape({ environmentId }, route)
    const uprights = landscape.filter(prop => kinds.some(kind => prop.kind === kind))
    expect(uprights.length).toBeGreaterThan(2)
    expect(uprights.every(({ rotation = 0 }) => Math.min(rotation, 360 - rotation) <= 30)).toBe(true)
  })

  it('biases an outside verge independent of the direction the road is drawn', () => {
    const controls = [point(-600, 0), point(0, 0), point(0, 600)]
    for (const direction of [controls, controls.toReversed()]) {
      const road = landscapeRoadGrid(geometry(direction).path)
      const outside = nearestLandscapeRoad(road, { x: -10, y: -70 }, 200)
      const inside = nearestLandscapeRoad(road, { x: -25, y: 30 }, 200)
      expect(outside?.outsideTurn).toBeGreaterThan(.7)
      expect(inside?.outsideTurn).toBe(0)
    }
  })

  it('keeps generated groups away from neighboring main-road sections, alternate arms and bridges', () => {
    const route = geometry([
      point(0, 0, { id: 'outbound' }), point(2_800, 0),
      point(2_800, 260), point(1_500, 260, { structure: 'overpass' }), point(0, 260),
    ], 'point-to-point', {
      splits: [{
        id: 'bypass', entry: { sectionId: 'outbound', fraction: .17 }, exit: { sectionId: 'outbound', fraction: .75 },
        interior: [point(765, -150), point(1_700, -150)],
      }],
    })
    const arm = route.path.splits?.[0]?.path
    expect(arm).toBeDefined()
    if (!arm) throw new Error('Expected the bypass to compile')
    const props = buildRoadsideLandscape({}, route)
    expect(props.length).toBeGreaterThan(15)
    for (const prop of props) {
      const radius = artRadius(prop)
      expect(nearestDistance(prop, route.path)).toBeGreaterThan(ROAD_GEOMETRY.edgeWidth / 2 + radius)
      expect(nearestDistance(prop, arm)).toBeGreaterThan(ROAD_GEOMETRY.edgeWidth / 2 + radius)
      expect(nearestDistance(prop, route.path, true)).toBeGreaterThan(100 + radius)
    }
  })

  it('protects authored scenery, water banks and open-course gates, and preserves distant groups on edit', () => {
    const route = geometry(straight)
    const original = buildRoadsideLandscape({}, route)
    const [tree, prop] = original.filter(item => item.x > 200 && item.x < 850)
    if (!tree || !prop) throw new Error('Expected test scenery to overlap')
    const water = { left: 1_000, right: 1_400, top: -240, bottom: -80, cellSize: 40 }
    const cells = Array.from({ length: 40 }, (_, index) =>
      ({ column: water.left / water.cellSize + index % 10, row: water.top / water.cellSize + Math.floor(index / 10), kind: 'water' as const }))
    const changed = geometry(straight, 'point-to-point', { terrain: { cellSize: water.cellSize, cells } })
    const authoredProp = { ...prop, scale: 1.4 }
    const authored = { trees: [{ x: tree.x, y: tree.y, scale: 1.4 }], scenery: [authoredProp] }
    const landscape = buildRoadsideLandscape(authored, changed)
    expect(landscape).not.toEqual(original)
    expect(landscape.filter(item => item.x > 1_900)).toEqual(original.filter(item => item.x > 1_900))
    for (const item of landscape) {
      const radius = artRadius(item)
      const bankGap = Math.hypot(Math.max(water.left - item.x, item.x - water.right, 0), Math.max(water.top - item.y, item.y - water.bottom, 0))
      expect(bankGap).toBeGreaterThan(radius)
      expect(Math.hypot(item.x - tree.x, item.y - tree.y)).toBeGreaterThan(radius + TREE_SIZE / 2 * 1.4)
      expect(Math.hypot(item.x - prop.x, item.y - prop.y)).toBeGreaterThan(radius + artRadius(authoredProp))
      expect(Math.hypot(item.x, item.y)).toBeGreaterThan(150 + radius)
      expect(Math.hypot(item.x - 3_600, item.y)).toBeGreaterThan(150 + radius)
    }
  })

  it('keeps distant roadside groups fixed when a draft circuit closes or a local corner changes', () => {
    const open = [
      point(0, 0), point(1_300, 0), point(2_600, 0),
      point(2_600, 1_500), point(1_300, 1_500), point(0, 1_500),
    ]
    const closed = [...open, point(0, 0)]
    const edit = closed.map((value, index) => index === 3 ? point(2_450, 1_460) : value)
    const farFromEdit = (prop: SceneryProp): boolean => prop.x > 380 && prop.x < 1_200 && Math.abs(prop.y) < 300
    const props = buildRoadsideLandscape({}, geometry(open, 'circuit')).filter(farFromEdit)
    expect(props.length).toBeGreaterThan(3)
    expect(buildRoadsideLandscape({}, geometry(closed, 'circuit')).filter(farFromEdit)).toEqual(props)
    expect(buildRoadsideLandscape({}, geometry(edit, 'circuit')).filter(farFromEdit)).toEqual(props)
  })
})
