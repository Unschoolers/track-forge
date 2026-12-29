import { CURB_ACCESS, type ZoneItem, type ZoneFeature } from './zoneItem'
import { ROAD_GEOMETRY } from '@/domain/config'
import { DISTRICT_COUNTS, DISTRICT_FINISHES, freightVariantFitsCrane } from './districtCatalog'
import type { CitySheetFeature } from './districtSheet'
import { gridPavement, joinCityPavements } from './streetJoins'
import { MARINA } from './marinaLayout'
import { marinaCandidates } from './marinaPlacement'
import { HABITAT_RULES, meadowHabitat } from './meadowHabitat'
import { CITY_WALK_WIDTH, type Frontage, streetFrontages, STREET_JOIN_REACH } from './streetFrontages'
import { clamp, distance } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/geometry/vector2'
import {
  MAX_ZONE_DENSITY, type SceneryZones, ZONE_CELL_SIZE, zoneCellKey, type ZoneCell, type ZoneKind,
} from '@/domain/track/sceneryZones'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { DistanceSample } from '@/domain/terrain/terrainDistanceLookup'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import { createGroundTileRandom, type WorldBounds } from './groundTexture'
import { zoneCellIndex, type ZoneCellIndex } from '@/domain/track/zoneCellIndex'
import {
  allowsZoneSurface, authoredZoneObstacles, CROWD_ROAD_LIMIT, nearZoneShore, overlapsAuthoredZoneObstacle,
  ZONE_ROAD_CLEARANCE, ZonePointIndex, zoneRoadLookup, type ZoneSurface,
} from './zonePlacementConstraints'

export type { ZoneItem } from './zoneItem'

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
const DISTRICT_HASH_MIX = 0x45d9f3b
const DISTRICT_HASH_SHIFT = 16
const CROWD_ART_RADIUS = 0.44
const MAX_CROWD_GROWTH = 1.28
const OPEN_WATER_DENSITY = 0.25
const HALF = 0.5
const GRID_START = 311
const DEEP_LOT = 200
const NEAR_SCALE = .81
const CITY_ANCHOR_JITTER = 3
const FINISH_NEIGHBORHOOD_CELLS = 12
const FRONTAGE_SHAPE_GROUPS = 2
const BLOCK_PERIOD = 4
const EMPTY_PLAN: readonly ZoneItem[] = []
const CARDINAL_CELLS: readonly Vector2[] = [{ x: -1, y: 0 }, { x: 1, y: 0 }, { x: 0, y: -1 }, { x: 0, y: 1 }]

const LEDGE_ANGLE = .39
const ZONE_RULES = {
  wetlands: [
    { feature: 'reeds', chance: 0.94, minSize: 32, maxSize: 56 },
    { feature: 'lilies', chance: 0.63, minSize: 24, maxSize: 42 },
  ],
  spectators: [{ feature: 'crowd', chance: 0.87, minSize: 60, maxSize: 80 }],
  'city-old-town': [
    { feature: 'old-town-block', chance: 1, minSize: 113, maxSize: 120, gridPeriod: BLOCK_PERIOD },
    { feature: 'tree', chance: .48, edgeChance: .38, minSize: 56, maxSize: 88 },
    { feature: 'shrub', chance: .24, edgeChance: .31, minSize: 18, maxSize: 30 },
  ],
  'city-downtown': [
    { feature: 'downtown-block', chance: 1, minSize: 113, maxSize: 120, gridPeriod: BLOCK_PERIOD },
    { feature: 'tree', chance: .38, edgeChance: .29, minSize: 50, maxSize: 76 },
    { feature: 'shrub', chance: .14, edgeChance: .22, minSize: 18, maxSize: 30 },
  ],
  'city-industrial': [
    { feature: 'freight-block', chance: 1, minSize: 114, maxSize: 120, gridPeriod: BLOCK_PERIOD },
    { feature: 'shrub', chance: .045, edgeChance: .09, minSize: 18, maxSize: 30 },
  ],
  'city-park': [
    { feature: 'tree', chance: .72, edgeChance: .39, minSize: 74, maxSize: 106 },
    { feature: 'city-bench', chance: .49, edgeChance: .69, minSize: 41, maxSize: 56 },
    { feature: 'shrub', chance: .44, edgeChance: .61, minSize: 28, maxSize: 38 },
    { feature: 'flowers', chance: .23, minSize: 24, maxSize: 35 },
  ],
} as const satisfies Partial<Record<ZoneKind, readonly ZoneRule[]>>

const CITY_SPECTATORS: readonly ZoneRule[] = [
  ...ZONE_RULES.spectators,
  { feature: 'city-festival', chance: .38, minSize: 38, maxSize: 52 },
]

// Spacing represents the occupied ground footprint. Canopies and low plants can
// interleave without putting trunks, roots or rock bases on the same point.
const BUILDING: FeatureLayout = { spacing: .49, surface: 'land', surfaceReach: .64, rotation: 0, priority: 4, gridAligned: true }
const FEATURE_LAYOUTS: Readonly<Record<ZoneFeature, FeatureLayout>> = {
  pine: { spacing: .17, surface: 'land', surfaceReach: .13, rotation: .28, priority: 2 },
  birch: { spacing: .21, surface: 'land', surfaceReach: .13, rotation: .28, priority: 2 },
  outcrop: { spacing: .16, surface: 'land', surfaceReach: .46, rotation: .12, priority: 3 },
  tree: { spacing: 0.24, surface: 'land', surfaceReach: 0.13, rotation: 0.28, priority: 2 },
  shrub: { spacing: 0.24, surface: 'land', surfaceReach: 0.29, rotation: 0.52, priority: 1 },
  flowers: { spacing: 0.18, surface: 'land', surfaceReach: 0.30, rotation: 0.7, priority: 0 },
  log: { spacing: 0.23, surface: 'land', surfaceReach: 0.37, rotation: FULL_ROTATION_RANGE, priority: 1 },
  boulder: { spacing: 0.36, surface: 'land', surfaceReach: 0.38, rotation: FULL_ROTATION_RANGE, priority: 2 },
  stones: { spacing: 0.22, surface: 'land', surfaceReach: 0.34, rotation: FULL_ROTATION_RANGE, priority: 0 },
  reeds: { spacing: 0.32, surface: 'shore', surfaceReach: 0, rotation: 0.66, priority: 1 },
  lilies: { spacing: 0.34, surface: 'water', surfaceReach: 0.50, rotation: FULL_ROTATION_RANGE, priority: 1 },
  crowd: { spacing: 0.53, surface: 'land', surfaceReach: 0.58, rotation: 0, priority: 2 },
  'old-town-block': BUILDING,
  'downtown-block': BUILDING,
  'freight-block': BUILDING,
  'city-marina': { spacing: MARINA.spacing / MARINA.size, surface: 'shore', surfaceReach: 0, rotation: 0, priority: MARINA.priority },
  'city-bench': { spacing: .39, surface: 'land', surfaceReach: .44, rotation: 0, priority: 1, gridAligned: true },
  'city-festival': { spacing: .41, surface: 'land', surfaceReach: .48, rotation: 0, priority: 0, gridAligned: true },
}

const ALL_ZONE_RULES = [...HABITAT_RULES, ...Object.values(ZONE_RULES).flat(), ...CITY_SPECTATORS]
export const MAX_ZONE_ITEM_SIZE = Math.max(MARINA.size, ...ALL_ZONE_RULES.map(rule =>
  rule.maxSize * (rule.feature === 'crowd' ? MAX_CROWD_GROWTH : 1)))

function maxSpacingRadius(rules: readonly ZoneRule[]): number {
  return Math.max(...rules.map(rule => rule.maxSize * FEATURE_LAYOUTS[rule.feature].spacing))
}
const MEADOW_MAX_SPACING = maxSpacingRadius([
  ...HABITAT_RULES, ...ZONE_RULES.wetlands, ...ZONE_RULES.spectators,
])
const CITY_MAX_SPACING = Math.max(MARINA.spacing, maxSpacingRadius([
  ...ZONE_RULES['city-old-town'], ...ZONE_RULES['city-downtown'], ...ZONE_RULES['city-industrial'], ...ZONE_RULES['city-park'], ...CITY_SPECTATORS,
]))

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

function locationInCell(cell: ZoneCell, rule: ZoneRule, random: () => number): Vector2 {
  const aligned = FEATURE_LAYOUTS[rule.feature].gridAligned === true || rule.gridPeriod !== undefined
  return { x: anchor(cell.x, random(), aligned), y: anchor(cell.y, random(), aligned) }
}

function isNearFrontage(lot?: Frontage): boolean {
  return lot !== undefined && lot.setback < DEEP_LOT
}

function isPaintedFeature(feature: ZoneFeature): feature is CitySheetFeature {
  return feature === 'city-bench' || feature === 'city-festival' || Object.hasOwn(DISTRICT_COUNTS, feature)
}

function districtFinish(cell: ZoneCell, roll: number): number {
  // Half of the roofs share a neighborhood finish; the other half sample the full palette.
  if (roll >= HALF) return Math.floor((roll - HALF) / HALF * DISTRICT_FINISHES)
  const x = Math.floor(cell.x / FINISH_NEIGHBORHOOD_CELLS)
  const y = Math.floor(cell.y / FINISH_NEIGHBORHOOD_CELLS)
  const neighborhood = createGroundTileRandom(DISTRICT_FINISHES, Math.imul(x, HASH_X) ^ Math.imul(y, HASH_Y))
  return Math.floor(neighborhood() * DISTRICT_FINISHES)
}

function lotAppearance(
  cell: ZoneCell, feature: CitySheetFeature, lot: Frontage | undefined, salt: number,
): Pick<ZoneItem, 'variant' | 'finish' | 'crane'> {
  // Keep artwork independent of position jitter and the density draw.
  const mixed = Math.imul(salt ^ (salt >>> DISTRICT_HASH_SHIFT), DISTRICT_HASH_MIX)
  const random = createGroundTileRandom(DISTRICT_FINISHES, mixed)
  const shape = random()
  if (feature === 'city-bench' || feature === 'city-festival') {
    return { variant: Math.floor(shape * ATLAS_VARIANTS), finish: Math.floor(random() * DISTRICT_FINISHES) }
  }
  const count = DISTRICT_COUNTS[feature]
  // Consecutive addresses draw from disjoint halves of the catalog. The cell roll
  // picks an individual shape, keeping its choice stable as neighboring lots change.
  const choices = count / FRONTAGE_SHAPE_GROUPS
  const variant = lot
    ? Math.floor(shape * choices) * FRONTAGE_SHAPE_GROUPS + lot.parity
    : Math.floor(shape * count)
  const crane = feature === 'freight-block' && isNearFrontage(lot) && freightVariantFitsCrane(variant)
  return { variant, finish: districtFinish(cell, random()), ...(crane && { crane: true }) }
}

function makeCandidate(cell: ZoneCell, rule: ZoneRule, ruleIndex: number, edge: boolean, lot?: Frontage): Candidate | undefined {
  if (!lot && !lotAllows(cell, rule)) return undefined
  const salt = Math.imul(cell.x, HASH_X) ^ Math.imul(cell.y, HASH_Y) ^ Math.imul(cell.seed, HASH_SEED)
  const random = createGroundTileRandom(ruleIndex, salt)
  const chance = edge ? rule.edgeChance ?? rule.chance : rule.chance
  const densityRoll = random() * MAX_ZONE_DENSITY / (chance * cell.density)
  if (densityRoll >= 1) return undefined
  const { feature } = rule
  const { spacing, rotation, priority } = FEATURE_LAYOUTS[feature]
  const { x, y } = lot ?? locationInCell(cell, rule, random)
  const scale = isNearFrontage(lot) ? NEAR_SCALE : 1
  const size = scale * (rule.minSize + random() * (rule.maxSize - rule.minSize))
  const angle = (random() - HALF) * (rotation + rotation) + (feature === 'outcrop' ? LEDGE_ANGLE : 0)
  const roll = random()
  const phase = random()
  const rank = priority + random()
  const item = { x, y, kind: cell.kind, feature, size, angle, phase, variant: Math.floor(roll * ATLAS_VARIANTS) }
  if (isPaintedFeature(feature)) {
    Object.assign(item, lotAppearance(cell, feature, lot, salt))
  }
  return { x, y, item, spacing: size * (rule.spacing ?? spacing), priority: rank, densityRoll }
}

function compareCandidate(a: Candidate, b: Candidate): number {
  return b.priority - a.priority || a.y - b.y || a.x - b.x
}

function survivesLocalSpacing(
  candidate: Candidate, nearby: ZonePointIndex<Candidate>, maxSpacing: number, rejectedBlocks?: ReadonlySet<Candidate>,
): boolean {
  for (const blocker of nearby.nearby(candidate, candidate.spacing + maxSpacing)) {
    if (rejectedBlocks?.has(blocker)) continue
    if (compareCandidate(blocker, candidate) < 0 && distance(blocker, candidate) < blocker.spacing + candidate.spacing) return false
  }
  return true
}

// Unbuilt lots at the transition from the offset rows to the grid should
// admit planting. Only occupied buildings can suppress a tree or shrub.
function streetSpacing(candidates: Candidate[], nearby: ZonePointIndex<Candidate>, maxSpacing: number) {
  const rejected = new Set<Candidate>()
  for (const candidate of candidates) {
    if (candidate.item.feature.endsWith('-block') && !survivesLocalSpacing(candidate, nearby, maxSpacing)) rejected.add(candidate)
  }
  return (candidate: Candidate) => {
    const { feature } = candidate.item
    if (feature.endsWith('-block')) return !rejected.has(candidate)
    const planting = (feature === 'tree' || feature === 'shrub') && candidate.item.kind !== 'city-park'
    return survivesLocalSpacing(candidate, nearby, maxSpacing, planting || feature === 'city-marina' ? rejected : undefined)
  }
}

function comparePaintOrder(a: ZoneItem, b: ZoneItem): number {
  return FEATURE_LAYOUTS[a.feature].priority - FEATURE_LAYOUTS[b.feature].priority || a.y - b.y || a.x - b.x
}

function orientCityFeature(item: ZoneItem, road: DistanceSample): number {
  if (!Number.isFinite(road.distance)) return item.angle
  return Math.atan2(road.gradient.x, -road.gradient.y)
}

type RoadSample = ReturnType<typeof zoneRoadLookup>
const BEND_LIMIT = .42

/** Sample the road at both ends of the frontage, limiting the turn at junctions. */
function roadBend(item: ZoneItem, road: DistanceSample, sample: RoadSample): number {
  if (!Number.isFinite(road.distance) || road.distance >= GRID_START) return 0
  const dx = road.gradient.y * item.size * HALF
  const dy = -road.gradient.x * item.size * HALF
  const a = sample({ x: item.x - dx, y: item.y - dy }).distance
  const b = sample({ x: item.x + dx, y: item.y + dy }).distance
  if (!Number.isFinite(a + b)) return 0
  return clamp((a + b - road.distance - road.distance) / (item.size * HALF), -BEND_LIMIT, BEND_LIMIT)
}

// A back-row address inside a bend may face a different, closer part of the road.
function curbAccess(item: ZoneItem, road: DistanceSample): number | undefined {
  if (item.feature === 'freight-block') return
  const backOfWalk = ROAD_GEOMETRY.edgeWidth * HALF + CITY_WALK_WIDTH
  const depth = (road.distance - backOfWalk + CURB_ACCESS.overlap) * CURB_ACCESS.unit / item.size
  return depth <= CURB_ACCESS.maxDepth ? depth : undefined
}

function orientCandidate(candidate: Candidate, road: DistanceSample, sample: RoadSample): Candidate {
  const { item } = candidate
  if (item.feature === 'crowd') return { ...candidate, item: { ...item, angle: Math.atan2(-road.gradient.x, road.gradient.y) } }
  if (item.feature.endsWith('-block')) {
    const access = curbAccess(item, road)
    return { ...candidate, item: {
      ...item, angle: orientCityFeature(item, road), bend: roadBend(item, road, sample),
      ...(access !== undefined && { curbAccess: access }),
    } }
  }
  if (FEATURE_LAYOUTS[item.feature].gridAligned) return { ...candidate, item: { ...item, angle: orientCityFeature(item, road) } }
  return candidate
}

function constrainCandidates(geometry: TrackGeometry, obstacles: ReturnType<typeof authoredZoneObstacles>) {
  const sampleRoad = zoneRoadLookup(geometry.path)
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
    return orientCandidate(candidate, road, sampleRoad)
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

function streetLots(geometry: TrackGeometry) {
  const sampleRoad = zoneRoadLookup(geometry.path)
  return (cell: ZoneCell): Frontage | undefined | false => {
    const lot = streetFrontages(geometry.path).get(zoneCellKey(cell.x, cell.y))
    if (lot) return lot
    const center = { x: (cell.x + HALF) * ZONE_CELL_SIZE, y: (cell.y + HALF) * ZONE_CELL_SIZE }
    // Beyond both built frontages the back streets are regular blocks.
    return sampleRoad(center).distance >= GRID_START ? undefined : false
  }
}

function rulesFor(cell: ZoneCell, edge: boolean, city: boolean): readonly ZoneRule[] {
  if (city && cell.kind === 'spectators') return CITY_SPECTATORS
  if (cell.kind === 'forest' || cell.kind === 'dark-forest' || cell.kind === 'rocky') return meadowHabitat(cell, edge)
  return ZONE_RULES[cell.kind]
}

function collectCandidates(
  index: ZoneCellIndex, cells: Iterable<ZoneCell>, constrain: ReturnType<typeof constrainCandidates>,
  lots: ReturnType<typeof streetLots> | undefined, marina: ReturnType<typeof marinaCandidates>,
) {
  const nearby = new ZonePointIndex<Candidate>()
  const candidates: Candidate[] = []
  const add = (candidate: Candidate) => {
    candidates.push(candidate)
    nearby.add(candidate)
  }
  for (const cell of cells) {
    const harbor = marina?.(cell)
    if (harbor) add(harbor)
    const edge = isZoneEdge(cell, index)
    const rules = rulesFor(cell, edge, Boolean(lots))
    rules.forEach((rule, ruleIndex) => {
      const lot = rule.gridPeriod && lots ? lots(cell) : undefined
      if (lot === false) return
      const sample = makeCandidate(cell, rule, ruleIndex, edge, lot)
      const candidate = sample && constrain(sample)
      if (!candidate) return
      const placed = !lot && rule.gridPeriod
        ? { ...candidate, item: gridPavement(candidate.item, cell, rule.gridPeriod) } : candidate
      add(placed)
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
  const lots = city ? streetLots(geometry) : undefined
  const maxSpacing = city ? CITY_MAX_SPACING : MEADOW_MAX_SPACING
  const winnerReach = maxSpacing + maxSpacing
  const neighborReach = Math.max(winnerReach * MAX_CROWD_GROWTH, city ? STREET_JOIN_REACH : 0)
  // A city planting can see a building whose own spacing needs one more ring.
  const spacingReach = city ? winnerReach + winnerReach : winnerReach
  const obstacles = authoredZoneObstacles(trees, scenery, environmentId)
  const constrain = constrainCandidates(geometry, obstacles)
  const marina = city ? marinaCandidates(geometry.path, obstacles) : undefined
  return (bounds?: WorldBounds): readonly ZoneItem[] => {
    // An item competes only with nearby candidates. Crowd scaling and street joins
    // query nearby winners, whose own placement needs a second margin.
    const winnerBounds = bounds && outset(bounds, neighborReach)
    const cells = winnerBounds ? index.inBounds(outset(winnerBounds, spacingReach)) : index.cells
    const { nearby, candidates } = collectCandidates(index, cells, constrain, lots, marina)
    const fits = city ? streetSpacing(candidates, nearby, maxSpacing)
      : (candidate: Candidate) => survivesLocalSpacing(candidate, nearby, maxSpacing)
    const winners = candidates.filter(candidate => inside(candidate, winnerBounds) && fits(candidate))
    const visible = bounds ? winners.filter(candidate => inside(candidate, bounds)) : winners
    const items = fitSpectators(visible, winners, constrain, geometry, maxSpacing).sort(comparePaintOrder)
    return city ? joinCityPavements(items, winners) : items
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
