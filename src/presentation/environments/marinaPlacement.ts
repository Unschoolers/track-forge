import type { Vector2 } from '@/domain/geometry/vector2'
import type { TerrainSurface } from '@/domain/terrain/terrainSurface'
import type { RoadPath } from '@/domain/track/roadPathTypes'
import { MAX_ZONE_DENSITY, ZONE_CELL_SIZE, ZONE_WORLD_LIMIT, type ZoneCell } from '@/domain/track/sceneryZones'
import { createGroundTileRandom } from './groundTexture'
import { MARINA } from './marinaLayout'
import type { ZoneItem } from './zoneItem'
import { type authoredZoneObstacles, overlapsAuthoredZoneObstacle, ZONE_ROAD_CLEARANCE, zoneRoadLookup } from './zonePlacementConstraints'

const BERTH_INTERVAL = 4
const BERTH_OFFSET = 2
const HALF = .5
const BANK_REACH = ZONE_CELL_SIZE * HALF + 1
const SHORE_REFINEMENT_STEPS = 5
const VARIANTS = 4
const PROBE_SPACING = 12
const SEED_STRIDE = 257
const DIRECTIONS: readonly Vector2[] = [{ x: 0, y: 1 }, { x: 0, y: -1 }, { x: 1, y: 0 }, { x: -1, y: 0 }]

interface MarinaCandidate extends Vector2 {
  readonly item: ZoneItem
  readonly spacing: number
  readonly priority: number
  readonly densityRoll: number
}

function probeAxis(first: number, last: number): number[] {
  const intervals = Math.ceil((last - first) / PROBE_SPACING)
  return Array.from({ length: intervals + 1 }, (_, index) => first + (last - first) * index / intervals)
}

const WATER_PROBES = probeAxis(MARINA.water.top, MARINA.water.bottom).flatMap(y =>
  probeAxis(MARINA.water.left, MARINA.water.right).map(x => ({ x, y })))
const LANDING_PROBES: readonly Vector2[] = [
  { x: MARINA.landing.x, y: MARINA.landing.y },
  { x: 0, y: MARINA.landing.y },
  { x: MARINA.landing.x + MARINA.landing.width, y: MARINA.landing.y },
]

function project(origin: Vector2, normal: Vector2, local: Vector2): Vector2 {
  return { x: origin.x + normal.y * local.x + normal.x * local.y, y: origin.y - normal.x * local.x + normal.y * local.y }
}

function nextBerth(index: number): boolean {
  return (index - BERTH_OFFSET) % BERTH_INTERVAL === 0
}

function findBank(terrain: TerrainSurface, center: Vector2, normal: Vector2): number | undefined {
  if (terrain.materialAt(project(center, normal, { x: 0, y: BANK_REACH })) !== 'water') return undefined
  let low = 0
  let high = BANK_REACH
  for (let index = 0; index < SHORE_REFINEMENT_STEPS; index++) {
    const distance = (low + high) * HALF
    if (terrain.materialAt(project(center, normal, { x: 0, y: distance })) === 'water') high = distance
    else low = distance
  }
  return (low + high) * HALF
}

function fitsShore(terrain: TerrainSurface, position: Vector2, normal: Vector2): boolean {
  return LANDING_PROBES.every(point => terrain.materialAt(project(position, normal, point)) !== 'water') &&
    WATER_PROBES.every(point => terrain.materialAt(project(position, normal, point)) === 'water')
}

function withinZoneWorld({ x, y }: Vector2): boolean {
  return Math.max(Math.abs(x), Math.abs(y)) + MARINA.spacing <= ZONE_WORLD_LIMIT
}

type FitsClearance = (position: Vector2, normal: Vector2) => boolean

function marinaPose(cell: ZoneCell, terrain: TerrainSurface, fitsClearance: FitsClearance) {
  const center = { x: (cell.x + HALF) * ZONE_CELL_SIZE, y: (cell.y + HALF) * ZONE_CELL_SIZE }
  if (terrain.materialAt(center) === 'water') return undefined
  for (const normal of DIRECTIONS) {
    if (!nextBerth(normal.x === 0 ? cell.x : cell.y)) continue
    const bank = findBank(terrain, center, normal)
    if (bank === undefined) continue
    const position = project(center, normal, { x: 0, y: bank - MARINA.bank })
    if (!withinZoneWorld(position) || !fitsShore(terrain, position, normal) || !fitsClearance(position, normal)) continue
    return { ...position, angle: Math.atan2(-normal.x, normal.y) }
  }
  return undefined
}

export function marinaCandidates(path: RoadPath, obstacles: ReturnType<typeof authoredZoneObstacles>) {
  const terrain = path.terrainSurface
  if (!terrain.contours.some(contour => contour.kind === 'water')) return undefined
  const sampleRoad = zoneRoadLookup(path)
  const fitsClearance: FitsClearance = (position, normal) => MARINA.clearance.every(part => {
    const center = project(position, normal, part)
    return sampleRoad(center).distance >= ZONE_ROAD_CLEARANCE + part.radius && !overlapsAuthoredZoneObstacle(obstacles, center, part.radius)
  })
  return (cell: ZoneCell): MarinaCandidate | undefined => {
    if (cell.kind !== 'city-industrial' || !(nextBerth(cell.x) || nextBerth(cell.y))) return undefined
    const random = createGroundTileRandom(cell.x + cell.seed * SEED_STRIDE, cell.y)
    const densityRoll = random() * MAX_ZONE_DENSITY / cell.density
    if (densityRoll >= 1) return undefined
    const pose = marinaPose(cell, terrain, fitsClearance)
    if (!pose) return undefined
    const { x, y, angle } = pose
    const item: ZoneItem = { x, y, angle, kind: cell.kind, feature: 'city-marina', size: MARINA.size, variant: Math.floor(random() * VARIANTS), phase: 0 }
    return { x, y, item, spacing: MARINA.spacing, priority: MARINA.priority + random(), densityRoll }
  }
}
