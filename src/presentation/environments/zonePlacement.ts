import { distance } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/geometry/vector2'
import {
  MAX_ZONE_DENSITY, type SceneryZones, ZONE_CELL_SIZE, type ZoneCell, type ZoneKind,
} from '@/domain/track/sceneryZones'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { DistanceSample } from '@/domain/terrain/terrainDistanceLookup'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import { createGroundTileRandom, type WorldBounds } from './groundTexture'
import { zoneCellIndex, type ZoneCellIndex } from './zoneCellIndex'
import {
  allowsZoneSurface, authoredZoneObstacles, CROWD_ROAD_LIMIT, nearZoneShore, overlapsAuthoredZoneObstacle,
  ZONE_ROAD_CLEARANCE, ZonePointIndex, zoneRoadLookup, type ZoneSurface,
} from './zonePlacementConstraints'

export interface ZoneItem extends Vector2 {
  readonly kind: ZoneKind
  readonly feature: ZoneFeature
  readonly size: number
  readonly angle: number
  readonly variant: number
  readonly phase: number
}

type ZoneFeature = 'tree' | 'shrub' | 'flowers' | 'log' | 'boulder' | 'stones' | 'reeds' | 'lilies' | 'crowd'
  | 'city-house' | 'city-building' | 'city-bin' | 'city-shelter'
  | 'city-container' | 'city-planter' | 'city-bench' | 'city-festival'

interface ZoneRule {
  readonly feature: ZoneFeature
  readonly chance: number
  readonly edgeChance?: number
  readonly minSize: number
  readonly maxSize: number
  readonly spacing?: number
  readonly gridPeriod?: number
}

interface FeatureLayout {
  readonly spacing: number
  readonly surface: ZoneSurface
  readonly surfaceReach: number
  readonly rotation: number
  readonly priority: number
  readonly gridAligned?: boolean
}

const FULL_ROTATION_RANGE = Math.PI
const CELL_INSET = 2
const CELL_INTERIOR = ZONE_CELL_SIZE - CELL_INSET - CELL_INSET
const ATLAS_VARIANTS = 4
const HASH_X = 73_856_093
const HASH_Y = 19_349_663
const HASH_SEED = 83_492_791
const CROWD_ART_RADIUS = 0.44
const MAX_CROWD_GROWTH = 1.28
const OPEN_WATER_DENSITY = 0.25
const HALF = 0.5
const QUARTER_TURN = Math.PI * HALF
const CITY_ANCHOR_JITTER = 3
const EMPTY_PLAN: readonly ZoneItem[] = []
const CARDINAL_CELLS: readonly Vector2[] = [{ x: -1, y: 0 }, { x: 1, y: 0 }, { x: 0, y: -1 }, { x: 0, y: 1 }]

const ZONE_RULES: Readonly<Record<ZoneKind, readonly ZoneRule[]>> = {
  forest: [
    { feature: 'tree', chance: 0.65, edgeChance: 0.39, minSize: 65, maxSize: 98 },
    { feature: 'shrub', chance: 0.66, edgeChance: 0.78, minSize: 29, maxSize: 48 },
    { feature: 'flowers', chance: 0.28, edgeChance: 0.69, minSize: 19, maxSize: 38 },
    { feature: 'log', chance: 0.12, minSize: 35, maxSize: 55 },
  ],
  'dark-forest': [
    { feature: 'tree', chance: 0.92, edgeChance: 0.64, minSize: 78, maxSize: 108, spacing: 0.18 },
    { feature: 'shrub', chance: 0.67, edgeChance: 0.76, minSize: 28, maxSize: 42 },
    { feature: 'flowers', chance: 0.08, edgeChance: 0.22, minSize: 17, maxSize: 31 },
    { feature: 'log', chance: 0.21, minSize: 35, maxSize: 54 },
  ],
  rocky: [
    { feature: 'boulder', chance: 0.72, minSize: 20, maxSize: 64 },
    { feature: 'stones', chance: 0.90, minSize: 15, maxSize: 35 },
  ],
  wetlands: [
    { feature: 'reeds', chance: 0.94, minSize: 32, maxSize: 56 },
    { feature: 'lilies', chance: 0.63, minSize: 24, maxSize: 42 },
  ],
  spectators: [{ feature: 'crowd', chance: 0.87, minSize: 60, maxSize: 80 }],
  'city-old-town': [
    { feature: 'city-house', chance: .8, edgeChance: .42, minSize: 65, maxSize: 90, gridPeriod: 3 },
    { feature: 'city-planter', chance: .47, edgeChance: .64, minSize: 30, maxSize: 43 },
    { feature: 'city-bin', chance: .12, minSize: 25, maxSize: 36 },
  ],
  'city-downtown': [
    { feature: 'city-building', chance: .88, edgeChance: .46, minSize: 92, maxSize: 116, gridPeriod: 4 },
    { feature: 'city-shelter', chance: .39, edgeChance: .54, minSize: 52, maxSize: 67 },
    { feature: 'city-planter', chance: .37, minSize: 28, maxSize: 38 },
    { feature: 'city-bin', chance: .16, minSize: 24, maxSize: 34 },
  ],
  'city-industrial': [
    { feature: 'city-container', chance: .85, edgeChance: .46, minSize: 56, maxSize: 74, gridPeriod: 2 },
    { feature: 'city-bin', chance: .2, minSize: 27, maxSize: 34 },
  ],
  'city-park': [
    { feature: 'tree', chance: .72, edgeChance: .39, minSize: 74, maxSize: 106, gridPeriod: 2 },
    { feature: 'city-bench', chance: .49, edgeChance: .69, minSize: 41, maxSize: 56 },
    { feature: 'city-planter', chance: .44, edgeChance: .61, minSize: 28, maxSize: 38 },
    { feature: 'flowers', chance: .23, minSize: 24, maxSize: 35 },
  ],
}

const CITY_SPECTATORS: readonly ZoneRule[] = [
  ...ZONE_RULES.spectators,
  { feature: 'city-festival', chance: .38, minSize: 38, maxSize: 52 },
]

// Spacing represents the occupied ground footprint. Canopies and low plants can
// interleave without putting trunks, roots or rock bases on the same point.
const FEATURE_LAYOUTS: Readonly<Record<ZoneFeature, FeatureLayout>> = {
  tree: { spacing: 0.24, surface: 'land', surfaceReach: 0.13, rotation: 0.28, priority: 2 },
  shrub: { spacing: 0.24, surface: 'land', surfaceReach: 0.29, rotation: 0.52, priority: 1 },
  flowers: { spacing: 0.18, surface: 'land', surfaceReach: 0.30, rotation: 0.7, priority: 0 },
  log: { spacing: 0.23, surface: 'land', surfaceReach: 0.37, rotation: FULL_ROTATION_RANGE, priority: 1 },
  boulder: { spacing: 0.36, surface: 'land', surfaceReach: 0.38, rotation: FULL_ROTATION_RANGE, priority: 2 },
  stones: { spacing: 0.22, surface: 'land', surfaceReach: 0.34, rotation: FULL_ROTATION_RANGE, priority: 0 },
  reeds: { spacing: 0.32, surface: 'shore', surfaceReach: 0, rotation: 0.66, priority: 1 },
  lilies: { spacing: 0.34, surface: 'water', surfaceReach: 0.50, rotation: FULL_ROTATION_RANGE, priority: 1 },
  crowd: { spacing: 0.53, surface: 'land', surfaceReach: 0.58, rotation: 0, priority: 2 },
  'city-house': { spacing: .49, surface: 'land', surfaceReach: .64, rotation: 0, priority: 3, gridAligned: true },
  'city-building': { spacing: .52, surface: 'land', surfaceReach: .64, rotation: 0, priority: 3, gridAligned: true },
  'city-bin': { spacing: .34, surface: 'land', surfaceReach: .4, rotation: 0, priority: 0, gridAligned: true },
  'city-shelter': { spacing: .42, surface: 'land', surfaceReach: .54, rotation: 0, priority: 2, gridAligned: true },
  'city-container': { spacing: .41, surface: 'land', surfaceReach: .54, rotation: 0, priority: 3, gridAligned: true },
  'city-planter': { spacing: .33, surface: 'land', surfaceReach: .45, rotation: 0, priority: 1, gridAligned: true },
  'city-bench': { spacing: .39, surface: 'land', surfaceReach: .44, rotation: 0, priority: 1, gridAligned: true },
  'city-festival': { spacing: .41, surface: 'land', surfaceReach: .48, rotation: 0, priority: 0, gridAligned: true },
}

const ALL_ZONE_RULES = [...Object.values(ZONE_RULES).flat(), ...CITY_SPECTATORS]
export const MAX_ZONE_ITEM_SIZE = Math.max(...ALL_ZONE_RULES.map(rule =>
  rule.maxSize * (rule.feature === 'crowd' ? MAX_CROWD_GROWTH : 1)))

function maxSpacingRadius(rules: readonly ZoneRule[]): number {
  return Math.max(...rules.map(rule => rule.maxSize * FEATURE_LAYOUTS[rule.feature].spacing))
}
const MEADOW_MAX_SPACING = maxSpacingRadius([
  ...ZONE_RULES.forest, ...ZONE_RULES['dark-forest'], ...ZONE_RULES.rocky, ...ZONE_RULES.wetlands, ...ZONE_RULES.spectators,
])
const CITY_MAX_SPACING = maxSpacingRadius([
  ...ZONE_RULES['city-old-town'], ...ZONE_RULES['city-downtown'], ...ZONE_RULES['city-industrial'], ...ZONE_RULES['city-park'], ...CITY_SPECTATORS,
])

interface Candidate extends Vector2 {
  readonly item: ZoneItem
  readonly spacing: number
  readonly priority: number
  readonly densityRoll: number
}

function isZoneEdge(cell: ZoneCell, index: ZoneCellIndex): boolean {
  return CARDINAL_CELLS.some(offset => index.kindAt(cell.x + offset.x, cell.y + offset.y) !== cell.kind)
}

function lotAllows(cell: ZoneCell, rule: ZoneRule): boolean {
  const period = rule.gridPeriod
  return period === undefined || (cell.x % period === 0 && cell.y % period === 0)
}

function anchor(cell: number, noise: number, gridAligned: boolean): number {
  if (gridAligned) return cell * ZONE_CELL_SIZE + ZONE_CELL_SIZE * HALF + (noise - HALF) * CITY_ANCHOR_JITTER
  return cell * ZONE_CELL_SIZE + CELL_INSET + noise * CELL_INTERIOR
}

function makeCandidate(cell: ZoneCell, rule: ZoneRule, ruleIndex: number, edge: boolean): Candidate | undefined {
  if (!lotAllows(cell, rule)) return undefined
  const salt = Math.imul(cell.x, HASH_X) ^ Math.imul(cell.y, HASH_Y) ^ Math.imul(cell.seed, HASH_SEED)
  const random = createGroundTileRandom(ruleIndex, salt)
  const chance = edge ? rule.edgeChance ?? rule.chance : rule.chance
  const densityRoll = random() * MAX_ZONE_DENSITY / (chance * cell.density)
  if (densityRoll >= 1) return undefined
  const { feature } = rule
  const { spacing, rotation, priority, gridAligned } = FEATURE_LAYOUTS[feature]
  const aligned = gridAligned === true || rule.gridPeriod !== undefined
  const x = anchor(cell.x, random(), aligned)
  const y = anchor(cell.y, random(), aligned)
  const size = rule.minSize + random() * (rule.maxSize - rule.minSize)
  const angle = (random() - HALF) * (rotation + rotation)
  const variant = Math.floor(random() * ATLAS_VARIANTS)
  const phase = random()
  return { x, y, item: { x, y, kind: cell.kind, feature, size, angle, variant, phase }, spacing: size * (rule.spacing ?? spacing), priority: priority + random(), densityRoll }
}

function compareCandidate(a: Candidate, b: Candidate): number {
  return b.priority - a.priority || a.y - b.y || a.x - b.x
}

function survivesLocalSpacing(candidate: Candidate, nearby: ZonePointIndex<Candidate>, maxSpacing: number): boolean {
  for (const blocker of nearby.nearby(candidate, candidate.spacing + maxSpacing)) {
    if (compareCandidate(blocker, candidate) < 0 && distance(blocker, candidate) < blocker.spacing + candidate.spacing) return false
  }
  return true
}

function comparePaintOrder(a: ZoneItem, b: ZoneItem): number {
  return FEATURE_LAYOUTS[a.feature].priority - FEATURE_LAYOUTS[b.feature].priority || a.y - b.y || a.x - b.x
}

function orientCityFeature(item: ZoneItem, road: DistanceSample): number {
  if (!Number.isFinite(road.distance) || item.feature === 'city-container') return item.angle
  const angle = Math.atan2(road.gradient.x, -road.gradient.y)
  return Math.round(angle / QUARTER_TURN) * QUARTER_TURN
}

function orientCandidate(candidate: Candidate, road: DistanceSample): Candidate {
  const { item } = candidate
  if (item.feature === 'crowd') return { ...candidate, item: { ...item, angle: Math.atan2(-road.gradient.x, road.gradient.y) } }
  if (FEATURE_LAYOUTS[item.feature].gridAligned) return { ...candidate, item: { ...item, angle: orientCityFeature(item, road) } }
  return candidate
}

function constrainCandidates(geometry: TrackGeometry, trees: readonly Vector2[], scenery: readonly Vector2[], environmentId: TrackEnvironmentId) {
  const sampleRoad = zoneRoadLookup(geometry.path)
  const obstacles = authoredZoneObstacles(trees, scenery, environmentId)
  const terrain = geometry.path.terrainSurface
  return (candidate: Candidate): Candidate | undefined => {
    const { item } = candidate
    const { surface, surfaceReach } = FEATURE_LAYOUTS[item.feature]
    const crowd = item.feature === 'crowd'
    const radius = item.size * (crowd ? CROWD_ART_RADIUS : Math.SQRT1_2)
    const road = sampleRoad(item)
    if (road.distance < ZONE_ROAD_CLEARANCE + radius) return undefined
    if ((crowd || item.feature === 'city-festival') && road.distance > CROWD_ROAD_LIMIT) return undefined
    if (!allowsZoneSurface(terrain, item, surface, surfaceReach * item.size)) return undefined
    // Low vegetation may coexist below a manually placed canopy; its actual
    // trunk and all solid ground footprints still win over generated features.
    const groundcover = item.feature === 'flowers' || item.feature === 'shrub'
    if (overlapsAuthoredZoneObstacle(obstacles, item, radius, groundcover)) return undefined
    if (item.feature === 'lilies' && candidate.densityRoll > OPEN_WATER_DENSITY && !nearZoneShore(terrain, item)) return undefined
    return orientCandidate(candidate, road)
  }
}

// Fit a larger group only after all positions have been decided. This keeps painted
// anchors, nearby trees and rocks stable, even where there is no space to grow.
function fitSpectators(
  visible: readonly Candidate[], winners: readonly Candidate[], constrain: ReturnType<typeof constrainCandidates>,
  geometry: TrackGeometry, maxSpacing: number,
): ZoneItem[] {
  if (!visible.some(({ item }) => item.feature === 'crowd')) return visible.map(candidate => candidate.item)
  const occupied = new ZonePointIndex<Candidate>()
  for (const winner of winners) occupied.add(winner)
  const sampleRoad = zoneRoadLookup(geometry.path)
  return visible.map(candidate => {
    const { item, spacing } = candidate
    if (item.feature !== 'crowd') return item
    const limit = (sampleRoad(item).distance - ZONE_ROAD_CLEARANCE) / CROWD_ART_RADIUS
    let scale = Math.min(MAX_CROWD_GROWTH, limit / item.size)
    for (const other of occupied.nearby(item, (spacing + maxSpacing) * scale)) {
      if (other === candidate) continue
      const gap = distance(item, other)
      // Adjacent groups share the free space proportionally.
      const room = other.item.feature === 'crowd' ? gap / (spacing + other.spacing) : (gap - other.spacing) / spacing
      scale = Math.min(scale, room)
    }
    const larger = { ...item, size: item.size * scale }
    return constrain({ ...candidate, item: larger })?.item ?? item
  })
}

function outset(bounds: WorldBounds, margin: number): WorldBounds {
  return { left: bounds.left - margin, top: bounds.top - margin, right: bounds.right + margin, bottom: bounds.bottom + margin }
}

function inside({ x, y }: Vector2, bounds: WorldBounds | undefined): boolean {
  return !bounds || (x >= bounds.left && y >= bounds.top && x <= bounds.right && y <= bounds.bottom)
}

function collectCandidates(
  index: ZoneCellIndex, cells: Iterable<ZoneCell>, constrain: ReturnType<typeof constrainCandidates>, city: boolean,
) {
  const nearby = new ZonePointIndex<Candidate>()
  const candidates: Candidate[] = []
  for (const cell of cells) {
    const edge = isZoneEdge(cell, index)
    const rules = city && cell.kind === 'spectators' ? CITY_SPECTATORS : ZONE_RULES[cell.kind]
    rules.forEach((rule, ruleIndex) => {
      const sample = makeCandidate(cell, rule, ruleIndex, edge)
      const candidate = sample && constrain(sample)
      if (!candidate) return
      candidates.push(candidate)
      nearby.add(candidate)
    })
  }
  return { nearby, candidates }
}

export interface ZonePlacement {
  itemsIn(bounds: WorldBounds): readonly ZoneItem[]
  all(): readonly ZoneItem[]
}

function createZonePlanner(
  zones: SceneryZones, geometry: TrackGeometry, trees: readonly Vector2[], scenery: readonly Vector2[], environmentId: TrackEnvironmentId,
) {
  const index = zoneCellIndex(zones)
  const city = environmentId === 'cityscape'
  const maxSpacing = city ? CITY_MAX_SPACING : MEADOW_MAX_SPACING
  const winnerReach = maxSpacing + maxSpacing
  const crowdNeighborReach = winnerReach * MAX_CROWD_GROWTH
  const constrain = constrainCandidates(geometry, trees, scenery, environmentId)
  return (bounds?: WorldBounds): readonly ZoneItem[] => {
    // An item competes only with nearby candidates. Crowd scaling additionally
    // queries nearby winners, whose own placement needs a second margin.
    const winnerBounds = bounds && outset(bounds, crowdNeighborReach)
    const cells = winnerBounds ? index.inBounds(outset(winnerBounds, winnerReach)) : index.cells
    const { nearby, candidates } = collectCandidates(index, cells, constrain, city)
    const winners = candidates.filter(candidate => inside(candidate, winnerBounds) && survivesLocalSpacing(candidate, nearby, maxSpacing))
    const visible = bounds ? winners.filter(candidate => inside(candidate, bounds)) : winners
    return fitSpectators(visible, winners, constrain, geometry, maxSpacing).sort(comparePaintOrder)
  }
}

export function createZonePlacement(
  zones: SceneryZones, geometry: TrackGeometry, trees: readonly Vector2[], scenery: readonly Vector2[], environmentId: TrackEnvironmentId = 'grass',
): ZonePlacement {
  const plan = createZonePlanner(zones, geometry, trees, scenery, environmentId)
  return { itemsIn: plan, all: () => plan() }
}

export function planZones(
  zones: SceneryZones, geometry: TrackGeometry, trees: readonly Vector2[], scenery: readonly Vector2[], environmentId: TrackEnvironmentId = 'grass',
): readonly ZoneItem[] {
  return zones.length ? createZonePlacement(zones, geometry, trees, scenery, environmentId).all() : EMPTY_PLAN
}
