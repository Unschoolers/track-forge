import { ROAD_GEOMETRY, WORLD_ELEVATION } from '@/domain/config'
import { distance } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/geometry/vector2'
import { DRIFT_HALF_WIDTH } from '@/domain/race/driftCourse'
import { createBucketDistanceLookup, type DistanceSample, type RoadSegment } from '@/domain/terrain/terrainDistanceLookup'
import type { TerrainSurface } from '@/domain/terrain/terrainSurface'
import type { RoadPath } from '@/domain/track/roadPathTypes'
import { MAX_SCENERY_SCALE, MIN_SCENERY_SCALE, TREE_SIZE } from '@/domain/track/sceneryTransform'
import { isSceneryPosition, SCENERY_KINDS_BY_ENVIRONMENT, type TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { zoneCellKey } from '@/domain/track/sceneryZones'
import { GRASS_SCENERY } from './grass'
import { getTrackEnvironment } from './index'

const ROAD_BUCKET_SIZE = 192
const POINT_BUCKET_SIZE = 64
const SQRT_HALF = Math.SQRT1_2
const HALF_WIDTH_RATIO = 0.5
const SHOULDER_GAP = 10
// Include the wider bridge rims and a gap between artwork and the shoulder.
export const ZONE_ROAD_CLEARANCE = ROAD_GEOMETRY.edgeWidth * HALF_WIDTH_RATIO + SHOULDER_GAP
export const DRIFT_ZONE_ROAD_CLEARANCE = DRIFT_HALF_WIDTH + SHOULDER_GAP
export const CROWD_ROAD_LIMIT = 116
const SHORE_REACH = 16
const SHORE_PROBE_CELL_COUNT = 3
const MAX_SHORE_PROBE_REACH = 110
const SHORE_BAND_PROBES = [
  ...Array.from({ length: SHORE_PROBE_CELL_COUNT }, (_, index) => (index + 1) * WORLD_ELEVATION.cellSize),
  MAX_SHORE_PROBE_REACH,
]
const WATER_DIRECTIONS: readonly Vector2[] = [
  { x: -1, y: 0 }, { x: 1, y: 0 }, { x: 0, y: -1 }, { x: 0, y: 1 },
  { x: -SQRT_HALF, y: -SQRT_HALF }, { x: SQRT_HALF, y: -SQRT_HALF },
  { x: -SQRT_HALF, y: SQRT_HALF }, { x: SQRT_HALF, y: SQRT_HALF },
]

type RoadLookup = (position: Vector2, reach?: number) => DistanceSample
const roadLookups = new WeakMap<RoadPath, RoadLookup>()

function append<K, T>(buckets: Map<K, T[]>, key: K, item: T): void {
  const bucket = buckets.get(key)
  if (bucket) bucket.push(item)
  else buckets.set(key, [item])
}

function indexRoadSegment(buckets: Map<string, RoadSegment[]>, segment: RoadSegment): void {
  const { start, end } = segment
  const left = Math.floor(Math.min(start.x, end.x) / ROAD_BUCKET_SIZE)
  const right = Math.floor(Math.max(start.x, end.x) / ROAD_BUCKET_SIZE)
  const top = Math.floor(Math.min(start.y, end.y) / ROAD_BUCKET_SIZE)
  const bottom = Math.floor(Math.max(start.y, end.y) / ROAD_BUCKET_SIZE)
  for (let row = top; row <= bottom; row += 1) {
    for (let column = left; column <= right; column += 1) append(buckets, zoneCellKey(column, row), segment)
  }
}

function indexRoadPath(buckets: Map<string, RoadSegment[]>, { points, closed }: RoadPath): void {
  const count = closed ? points.length : points.length - 1
  for (let index = 0; index < count; index += 1) {
    const start = points[index]
    const end = points[(index + 1) % points.length]
    if (start && end) indexRoadSegment(buckets, { start, end })
  }
}

export function zoneRoadLookup(path: RoadPath): RoadLookup {
  const cached = roadLookups.get(path)
  if (cached) return cached
  const buckets = new Map<string, RoadSegment[]>()
  indexRoadPath(buckets, path)
  for (const split of path.splits ?? []) indexRoadPath(buckets, split.path)
  const sample = createBucketDistanceLookup(buckets)
  // Rear cottage addresses can span two buckets across the road. Keep their
  // wider neighborhood separate so nearby vegetation retains its hot cache.
  const far = createBucketDistanceLookup(buckets)
  const lookup: RoadLookup = (position, reach = ROAD_BUCKET_SIZE) => {
    const query = reach > ROAD_BUCKET_SIZE ? far : sample
    return query(position, {
      column: Math.floor(position.x / ROAD_BUCKET_SIZE),
      row: Math.floor(position.y / ROAD_BUCKET_SIZE),
    }, Math.ceil(reach / ROAD_BUCKET_SIZE))
  }
  roadLookups.set(path, lookup)
  return lookup
}

export class ZonePointIndex<T extends Vector2> {
  // Candidate spacing probes many empty neighbors. Use numeric rows and
  // columns so these lookups do not allocate strings for every empty cell.
  private readonly rows = new Map<number, Map<number, T[]>>()

  add(point: T): void {
    const row = Math.floor(point.y / POINT_BUCKET_SIZE)
    let columns = this.rows.get(row)
    if (!columns) {
      columns = new Map()
      this.rows.set(row, columns)
    }
    append(columns, Math.floor(point.x / POINT_BUCKET_SIZE), point)
  }

  *nearby({ x, y }: Vector2, reach: number): Iterable<T> {
    if (this.rows.size === 0) return
    const left = Math.floor((x - reach) / POINT_BUCKET_SIZE)
    const right = Math.floor((x + reach) / POINT_BUCKET_SIZE)
    const top = Math.floor((y - reach) / POINT_BUCKET_SIZE)
    const bottom = Math.floor((y + reach) / POINT_BUCKET_SIZE)
    for (let row = top; row <= bottom; row += 1) {
      const columns = this.rows.get(row)
      if (!columns) continue
      for (let column = left; column <= right; column += 1) {
        const bucket = columns.get(column)
        if (bucket) yield* bucket
      }
    }
  }
}

interface AuthoredObstacle extends Vector2 {
  readonly radius: number
  readonly rootRadius?: number
}

const TREE_ROOT_RATIO = .13
const MAX_PROP_RADIUS = GRASS_SCENERY['grass-log'].radius
function maxPropRadius(environment: TrackEnvironmentId): number {
  return Math.max(...Object.values(getTrackEnvironment(environment).scenery).map(art => art.radius))
}

const MAX_PROP_RADII: Readonly<Record<TrackEnvironmentId, number>> = {
  grass: MAX_PROP_RADIUS,
  cityscape: maxPropRadius('cityscape'),
  desert: maxPropRadius('desert'),
  'kids-room': maxPropRadius('kids-room'),
}
const MAX_OBSTACLE_RADIUS = Math.max(
  TREE_SIZE * SQRT_HALF, Math.max(...Object.values(MAX_PROP_RADII)) * Math.SQRT2,
) * MAX_SCENERY_SCALE

function obstacleScale(point: Vector2): number {
  if (!('scale' in point) || typeof point.scale !== 'number' || !Number.isFinite(point.scale)) return 1
  return Math.max(MIN_SCENERY_SCALE, Math.min(MAX_SCENERY_SCALE, point.scale))
}

function propRadius(point: Vector2, environmentId: TrackEnvironmentId): number {
  if (!('kind' in point)) return MAX_PROP_RADIUS
  const kind = SCENERY_KINDS_BY_ENVIRONMENT[environmentId].find(name => name === point.kind)
  if (kind) return getTrackEnvironment(environmentId).scenery[kind]?.radius ?? MAX_PROP_RADII[environmentId]
  if (environmentId === 'desert') return MAX_PROP_RADII.desert
  const grassKind = SCENERY_KINDS_BY_ENVIRONMENT.grass.find(name => name === point.kind)
  return grassKind ? GRASS_SCENERY[grassKind].radius : MAX_PROP_RADIUS
}

export function authoredZoneObstacles(trees: readonly Vector2[], scenery: readonly Vector2[], environmentId: TrackEnvironmentId = 'grass'): ZonePointIndex<AuthoredObstacle> {
  const obstacles = new ZonePointIndex<AuthoredObstacle>()
  for (const tree of trees) {
    if (!isSceneryPosition(tree)) continue
    const scale = obstacleScale(tree)
    obstacles.add({ x: tree.x, y: tree.y, radius: TREE_SIZE * SQRT_HALF * scale, rootRadius: TREE_SIZE * TREE_ROOT_RATIO * scale })
  }
  for (const prop of scenery) {
    if (isSceneryPosition(prop)) obstacles.add({ x: prop.x, y: prop.y, radius: propRadius(prop, environmentId) * (environmentId === 'cityscape' ? 1 : Math.SQRT2) * obstacleScale(prop) })
  }
  return obstacles
}

export function overlapsAuthoredZoneObstacle(
  obstacles: ZonePointIndex<AuthoredObstacle>, position: Vector2, radius: number, groundcover = false,
): boolean {
  for (const obstacle of obstacles.nearby(position, radius + MAX_OBSTACLE_RADIUS)) {
    const occupied = groundcover ? obstacle.rootRadius ?? obstacle.radius : obstacle.radius
    if (distance(position, obstacle) < radius + occupied) return true
  }
  return false
}

export type ZoneSurface = 'land' | 'water' | 'shore'

function hasMaterialAtReach(terrain: TerrainSurface, position: Vector2, reach: number, water: boolean): boolean {
  return WATER_DIRECTIONS.some(direction => {
    const sample = { x: position.x + direction.x * reach, y: position.y + direction.y * reach }
    return (terrain.materialAt(sample) === 'water') === water
  })
}

export function allowsZoneSurface(terrain: TerrainSurface, position: Vector2, surface: ZoneSurface, reach: number): boolean {
  const water = terrain.materialAt(position) === 'water'
  if (surface === 'shore') return hasMaterialAtReach(terrain, position, SHORE_REACH, !water)
  return water === (surface === 'water') && !hasMaterialAtReach(terrain, position, reach, !water)
}

/** Probe the compiled shoreline at terrain-cell intervals without scanning a whole pond. */
export function nearZoneShore(terrain: TerrainSurface, position: Vector2): boolean {
  return SHORE_BAND_PROBES.some(reach => hasMaterialAtReach(terrain, position, reach, false))
}
