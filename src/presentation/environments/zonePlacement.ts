import { castReach } from './desert/relief'
import { lotsOverlap } from './desert/lotSpacing'
import { DESERT_FEATURES, desertVariant, isDesertFeature } from './desert/catalog'
import { CURB_ACCESS, type ZoneItem, type ZoneFeature } from './zoneItem'
import { ROAD_GEOMETRY } from '@/domain/config'
import { DISTRICT_COUNTS, DISTRICT_FINISHES, freightVariantFitsCrane } from './districtCatalog'
import type { CitySheetFeature } from './districtSheet'
import { gridPavement, joinCityPavements } from './streetJoins'
import { marinaCandidates } from './marinaPlacement'
import { PLUSH_FINISHES } from './kidsRoom/plushPaint'
import { farmsteadPlacement } from './meadow/farmsteadPlacement'
import { PASTURE_FARMSTEAD } from './meadow/zones'
import { MAX_CROWD_GROWTH, ZONE_CATALOGS } from './zones'
import { featherZoneFringe, type ZoneBoundary, zoneBoundary, ZONE_FRINGE_REACH } from './zoneFringe'
import { FEATURE_LAYOUTS, isKidsZoneFeature } from './zones/layouts'
import type { ZoneDefinitions, ZoneRule } from './zones/types'
import { CITY_WALK_WIDTH, DOWNTOWN_WALK_WIDTH, type Frontage, streetFrontages, STREET_JOIN_REACH } from './streetFrontages'
import { clamp, distance } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/geometry/vector2'
import {
  MAX_ZONE_DENSITY, type SceneryZones, ZONE_CELL_SIZE, zoneCellKey, type ZoneCell,
} from '@/domain/track/sceneryZones'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { DistanceSample } from '@/domain/terrain/terrainDistanceLookup'
import type { TerrainSurface } from '@/domain/terrain/terrainSurface'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import { createGroundTileRandom, type WorldBounds } from './groundTexture'
import { zoneCellIndex, type ZoneCellIndex } from '@/domain/track/zoneCellIndex'
import {
  allowsZoneSurface, authoredZoneObstacles, CROWD_ROAD_LIMIT, nearZoneShore, overlapsAuthoredZoneObstacle,
  ZONE_ROAD_CLEARANCE, ZonePointIndex, zoneRoadLookup,
} from './zonePlacementConstraints'
import { rejectZoneCell, type ZoneRejection, type ZoneRejectionSink } from './zonePlacementReview'

export { MAX_ZONE_ITEM_SIZE } from './zones'
export type { ZoneItem } from './zoneItem'
export type { ZoneRejection } from './zonePlacementReview'

const CELL_INSET = 2
const CELL_INTERIOR = ZONE_CELL_SIZE - CELL_INSET - CELL_INSET
const ATLAS_VARIANTS = 4
const HASH_X = 73_856_093
const HASH_Y = 19_349_663
const HASH_SEED = 83_492_791
const DISTRICT_HASH_MIX = 0x45d9f3b
const DISTRICT_HASH_SHIFT = 16
const CROWD_ART_RADIUS = 0.44
// Toy stamps retain their southeast shadow within this radius.
const TOY_ART_RADIUS = .85
const TOY_SPECTATOR_ROAD_LIMIT = 131
const OPEN_WATER_DENSITY = 0.25
const HALF = 0.5
const GRID_START = 311
const DEEP_LOT = 200
const NEAR_SCALE = .81
const CITY_ANCHOR_JITTER = 3
const ORCHARD_JITTER = 9
const FINISH_NEIGHBORHOOD_CELLS = 12
const FRONTAGE_SHAPE_GROUPS = 2
const EMPTY_PLAN: readonly ZoneItem[] = []
const CELLS_PER_SLICE = 64
const CANDIDATES_PER_SLICE = 128

const LEDGE_ANGLE = .39

interface Candidate extends Vector2 {
  readonly item: ZoneItem
  readonly spacing: number
  readonly priority: number
  readonly densityRoll: number
}

function lotAllows(cell: ZoneCell, rule: ZoneRule): boolean {
  const period = rule.gridPeriod
  if (period === undefined) return true
  if (cell.y % period !== 0) return false
  // Quincunx rows leave diagonal walking lanes between fruit trees.
  const offset = rule.feature === 'fruit-tree' ? cell.y / period : 0
  return (cell.x + offset) % period === 0
}

function anchor(cell: number, noise: number, jitter: number): number {
  if (jitter) return cell * ZONE_CELL_SIZE + ZONE_CELL_SIZE * HALF + (noise - HALF) * jitter
  return cell * ZONE_CELL_SIZE + CELL_INSET + noise * CELL_INTERIOR
}

function locationInCell(cell: ZoneCell, rule: ZoneRule, random: () => number): Vector2 {
  const aligned = FEATURE_LAYOUTS[rule.feature].gridAligned === true || rule.gridPeriod !== undefined
  const jitter = rule.feature === 'fruit-tree' ? ORCHARD_JITTER : CITY_ANCHOR_JITTER
  return { x: anchor(cell.x, random(), aligned ? jitter : 0), y: anchor(cell.y, random(), aligned ? jitter : 0) }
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

function candidateVariant(rule: ZoneRule, roll: number): number {
  const variants = rule.variants
  return variants ? variants[Math.floor(roll * variants.length)] ?? variants[0] : Math.floor(roll * ATLAS_VARIANTS)
}

function cottageShape(lot: Frontage | undefined, roll: number, phase: number): number {
  if (!lot) return Math.floor(roll * ATLAS_VARIANTS)
  const rear = !isNearFrontage(lot)
  const pair = Math.floor((rear ? phase : roll) * FRONTAGE_SHAPE_GROUPS)
  return pair * FRONTAGE_SHAPE_GROUPS + lot.parity + (rear ? ATLAS_VARIANTS : 0)
}

function applyLotStyle(item: ZoneItem, cell: ZoneCell, lot: Frontage | undefined, salt: number, roll: number): void {
  const { feature } = item
  if (feature === 'fruit-tree') Object.assign(item, { finish: Math.floor(item.phase * ATLAS_VARIANTS) })
  if (feature === 'market') Object.assign(item, { variant: Math.floor(item.phase * ATLAS_VARIANTS) })
  if (feature === 'cottage') {
    Object.assign(item, { variant: cottageShape(lot, roll, item.phase), finish: districtFinish(cell, item.phase) })
  }
  if (isPaintedFeature(feature)) Object.assign(item, lotAppearance(cell, feature, lot, salt))
  if (!isDesertFeature(feature)) return
  const variant = desertVariant(feature, roll, lot?.parity)
  const finish = Math.floor(item.phase * DISTRICT_FINISHES)
  Object.assign(item, DESERT_FEATURES[feature].sheet === 'outposts' ? { variant, finish } : { variant })
}

function villageLot(feature: ZoneFeature): boolean {
  return feature === 'cottage' || feature === 'market'
}

function candidateSize(rule: ZoneRule, lot: Frontage | undefined, roll: number): number {
  // Both rows of cottages need room between a rear gate and the next roof.
  const compact = villageLot(rule.feature) ? Boolean(lot) : !rule.wideFrontage && isNearFrontage(lot)
  const scale = compact ? NEAR_SCALE : 1
  return scale * (rule.minSize + roll * (rule.maxSize - rule.minSize))
}

function makeCandidate(cell: ZoneCell, rule: ZoneRule, ruleIndex: number, edge: boolean, lot?: Frontage): Candidate | 'density' | undefined {
  if (!lot && !lotAllows(cell, rule)) return undefined
  const salt = Math.imul(cell.x, HASH_X) ^ Math.imul(cell.y, HASH_Y) ^ Math.imul(cell.seed, HASH_SEED)
  const random = createGroundTileRandom(ruleIndex, salt)
  const chance = edge ? rule.edgeChance ?? rule.chance : rule.chance
  const densityRoll = random() * MAX_ZONE_DENSITY / (chance * cell.density)
  if (densityRoll >= 1) return 'density'
  const { feature } = rule
  const { spacing, rotation, priority } = FEATURE_LAYOUTS[feature]
  const { x, y } = lot ?? locationInCell(cell, rule, random)
  const size = candidateSize(rule, lot, random())
  const angle = (random() - HALF) * (rotation + rotation) + (feature === 'outcrop' ? LEDGE_ANGLE : 0)
  const roll = random()
  const phase = random()
  const rank = priority + random() + Number(rule.wideFrontage ?? false)
  const item = { x, y, kind: cell.kind, feature, size, angle, phase, variant: candidateVariant(rule, roll) }
  applyLotStyle(item, cell, lot, salt, roll)
  if (feature === 'kids-teddy') Object.assign(item, { finish: Math.floor(random() * PLUSH_FINISHES) })
  return { x, y, item, spacing: size * (rule.spacing ?? spacing), priority: rank, densityRoll }
}

function compareCandidate(a: Candidate, b: Candidate): number {
  return b.priority - a.priority || a.y - b.y || a.x - b.x
}

function footprintsOverlap(a: Candidate, b: Candidate): boolean {
  const gap = distance(a, b)
  if (gap >= a.spacing + b.spacing) return false
  const squareA = FEATURE_LAYOUTS[a.item.feature].squareLot
  const squareB = FEATURE_LAYOUTS[b.item.feature].squareLot
  if (squareA && squareB) return lotsOverlap(a.item, b.item)
  // Leave the verges available to palms and scrub.
  if (squareA) return gap < a.item.size * HALF + b.spacing
  if (squareB) return gap < b.item.size * HALF + a.spacing
  return true
}

function survivesLocalSpacing(
  candidate: Candidate, nearby: ZonePointIndex<Candidate>, maxSpacing: number, rejectedBlocks?: ReadonlySet<Candidate>,
): boolean {
  for (const blocker of nearby.nearby(candidate, candidate.spacing + maxSpacing)) {
    if (rejectedBlocks?.has(blocker)) continue
    if (compareCandidate(blocker, candidate) < 0 && footprintsOverlap(blocker, candidate)) return false
  }
  return true
}

// Reserve the footprint of occupied buildings only. Rejected lots at
// a bend should still admit plants in the city and small toys in the room.
function isBuilding({ item }: Candidate): boolean {
  return item.feature.endsWith('-block') || FEATURE_LAYOUTS[item.feature].squareLot === true
}

function canFillLot({ feature, kind }: ZoneItem): boolean {
  if (isKidsZoneFeature(feature) || feature === 'city-marina') return true
  return (feature === 'tree' || feature === 'shrub') && kind !== 'city-park'
}

function* streetSpacing(candidates: Candidate[], nearby: ZonePointIndex<Candidate>, maxSpacing: number) {
  const rejected = new Set<Candidate>()
  let visited = 0
  for (const candidate of candidates) {
    visited++
    if (visited % CANDIDATES_PER_SLICE === 0) yield
    if (isBuilding(candidate) && !survivesLocalSpacing(candidate, nearby, maxSpacing)) rejected.add(candidate)
  }
  return (candidate: Candidate) => {
    if (isBuilding(candidate)) return !rejected.has(candidate)
    return survivesLocalSpacing(candidate, nearby, maxSpacing, canFillLot(candidate.item) ? rejected : undefined)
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
interface ZoneRoad {
  readonly sample: RoadSample
  readonly offset: number
}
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

function isToySpectator(item: ZoneItem): boolean {
  return item.kind === 'spectators' && isKidsZoneFeature(item.feature)
}

function artworkRadius({ feature, size }: ZoneItem): number {
  if (feature === 'crowd') return size * CROWD_ART_RADIUS
  return size * (isKidsZoneFeature(feature) ? TOY_ART_RADIUS : Math.SQRT1_2)
}

function audienceRoadLimit(item: ZoneItem): number {
  if (item.feature === 'toy-stand' || isToySpectator(item)) return TOY_SPECTATOR_ROAD_LIMIT
  return item.feature === 'crowd' || item.feature === 'city-festival' ? CROWD_ROAD_LIMIT : Number.POSITIVE_INFINITY
}

// A back-row address inside a bend may face a different, closer part of the road.
function curbAccess(item: ZoneItem, distanceToCenter: number): number | undefined {
  if (item.feature === 'freight-block') return
  const backOfWalk = ROAD_GEOMETRY.edgeWidth * HALF + CITY_WALK_WIDTH
  const depth = (distanceToCenter - backOfWalk + CURB_ACCESS.overlap) * CURB_ACCESS.unit / item.size
  return depth <= CURB_ACCESS.maxDepth ? depth : undefined
}

// Forward is local +Y. Tuck the driveway below the shoulder or just inside
// the back edge of the Strip promenade. Rear lots have no driveway.
function desertEntrance(item: ZoneItem, distanceToCenter: number): number | undefined {
  const inset = item.feature === 'casino' ? DOWNTOWN_WALK_WIDTH - CURB_ACCESS.overlap : -CURB_ACCESS.overlap
  const depth = (distanceToCenter - ROAD_GEOMETRY.edgeWidth * HALF - inset) * CURB_ACCESS.unit / item.size
  return depth <= CURB_ACCESS.unit + CURB_ACCESS.overlap + CURB_ACCESS.overlap ? depth : undefined
}

function orientCandidate(candidate: Candidate, road: DistanceSample, { sample, offset }: ZoneRoad): Candidate {
  const { item } = candidate
  if (item.feature === 'crowd') return { ...candidate, item: { ...item, angle: Math.atan2(-road.gradient.x, road.gradient.y) } }
  if (item.feature.endsWith('-block')) {
    const access = curbAccess(item, road.distance - offset)
    return { ...candidate, item: {
      ...item, angle: orientCityFeature(item, road), bend: roadBend(item, road, sample),
      ...(access !== undefined && { curbAccess: access }),
    } }
  }
  if (isDesertFeature(item.feature) && FEATURE_LAYOUTS[item.feature].squareLot) {
    const depth = desertEntrance(item, road.distance - offset)
    const angle = orientCityFeature(item, road)
    return { ...candidate, item: { ...item, angle, ...(depth !== undefined && { curbAccess: depth }) } }
  }
  if (FEATURE_LAYOUTS[item.feature].gridAligned || isToySpectator(item)) return { ...candidate, item: { ...item, angle: orientCityFeature(item, road) } }
  return candidate
}

type ZoneObstacles = ReturnType<typeof authoredZoneObstacles>

function constraintFailure(
  candidate: Candidate, terrain: TerrainSurface, obstacles: ZoneObstacles, roadDistance: number, radius: number,
): ZoneRejection['reason'] | undefined {
  const { item } = candidate
  const { surface, surfaceReach } = FEATURE_LAYOUTS[item.feature]
  if (roadDistance < ZONE_ROAD_CLEARANCE + radius) return 'road'
  if (roadDistance > audienceRoadLimit(item)) return 'distance'
  if (!allowsZoneSurface(terrain, item, surface, surfaceReach * item.size)) return 'surface'
  // Low vegetation may coexist below a manually placed canopy; its actual
  // trunk and all solid ground footprints still win over generated features.
  const groundcover = item.feature === 'flowers' || item.feature === 'shrub'
  if (overlapsAuthoredZoneObstacle(obstacles, item, radius, groundcover)) return 'obstacle'
  if (item.feature === 'lilies' && candidate.densityRoll > OPEN_WATER_DENSITY && !nearZoneShore(terrain, item)) return 'surface'
}

function constrainCandidates(terrain: TerrainSurface, obstacles: ZoneObstacles, zoneRoad: ZoneRoad) {
  const { sample, offset } = zoneRoad
  return (candidate: Candidate, reject?: ZoneRejectionSink): Candidate | undefined => {
    const { item } = candidate
    const radius = artworkRadius(item)
    const road = sample(item, villageLot(item.feature) ? GRID_START : undefined)
    const reason = constraintFailure(candidate, terrain, obstacles, road.distance - offset, radius)
    if (reason) {
      reject?.({ kind: item.kind, feature: item.feature, x: item.x, y: item.y, reason })
      return
    }
    return orientCandidate(candidate, road, zoneRoad)
  }
}

// Fit a larger group only after all positions have been decided. This keeps painted
// anchors, nearby trees and rocks stable, even where there is no space to grow.
function fitSpectators(
  visible: readonly Candidate[], winners: readonly Candidate[], constrain: ReturnType<typeof constrainCandidates>,
  { sample, offset }: ZoneRoad, maxSpacing: number,
): ZoneItem[] {
  if (!visible.some(({ item }) => item.feature === 'crowd')) return visible.map(candidate => candidate.item)
  const occupied = new ZonePointIndex<Candidate>()
  for (const winner of winners) occupied.add(winner)
  return visible.map(candidate => {
    const { item, spacing } = candidate
    if (item.feature !== 'crowd') return item
    const limit = (sample(item).distance - offset - ZONE_ROAD_CLEARANCE) / CROWD_ART_RADIUS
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

const BED_REACH = .53
function habitat(item: ZoneItem) {
  return item.feature === 'mesa' || (item.feature === 'palm' && item.kind === 'desert-oasis')
}

// Each side covers the same point, weighted by the size of its stamp. The
// outermost edge stays inside the same clearance used by constrainCandidates.
function dressDesert(items: ZoneItem[], winners: readonly Candidate[], geometry: TrackGeometry): ZoneItem[] {
  const beds = new ZonePointIndex<ZoneItem>()
  let largest = 0
  for (const { item } of winners) {
    if (!habitat(item)) continue
    beds.add(item)
    largest = Math.max(largest, item.size)
  }
  return items.map(item => {
    if (item.feature === 'crowd') return { ...item, rally: true }
    if (!isDesertFeature(item.feature)) return item
    const cast = castReach(item, geometry.path.terrainSurface)
    if (!habitat(item)) return { ...item, cast }
    const desertLinks: Vector2[] = []
    for (const other of beds.nearby(item, (item.size + largest) * BED_REACH)) {
      if (other === item || other.kind !== item.kind) continue
      const span = item.size + other.size
      if (distance(item, other) > span * BED_REACH) continue
      const scale = CURB_ACCESS.unit / span
      desertLinks.push({ x: (other.x - item.x) * scale, y: (other.y - item.y) * scale })
    }
    return { ...item, cast, ...(desertLinks.length && { desertLinks }) }
  })
}

function outset(bounds: WorldBounds, margin: number): WorldBounds {
  return { left: bounds.left - margin, top: bounds.top - margin, right: bounds.right + margin, bottom: bounds.bottom + margin }
}

function inside({ x, y }: Vector2, bounds: WorldBounds | undefined): boolean {
  return !bounds || (x >= bounds.left && y >= bounds.top && x <= bounds.right && y <= bounds.bottom)
}

function streetLots(geometry: TrackGeometry, { sample, offset }: ZoneRoad) {
  const frontages = new Map<boolean, ReadonlyMap<string, Frontage>>()
  return (cell: ZoneCell, rule: ZoneRule): Frontage | undefined | false | 'site' => {
    const wide = rule.wideFrontage ?? false
    let addresses = frontages.get(wide)
    if (!addresses) {
      addresses = streetFrontages(geometry.path, wide, offset)
      frontages.set(wide, addresses)
    }
    const lot = addresses.get(zoneCellKey(cell.x, cell.y))
    if (lot) return lot
    if (!lotAllows(cell, rule)) return false
    const center = { x: (cell.x + HALF) * ZONE_CELL_SIZE, y: (cell.y + HALF) * ZONE_CELL_SIZE }
    // Beyond both built frontages the back streets are regular blocks.
    return sample(center, villageLot(rule.feature) ? GRID_START : undefined).distance >= GRID_START + offset ? undefined : 'site'
  }
}

interface PlacementContext {
  readonly definitions: ZoneDefinitions
  readonly lots: ReturnType<typeof streetLots> | undefined
  readonly constrain: ReturnType<typeof constrainCandidates>
  readonly marina: ReturnType<typeof marinaCandidates>
  readonly farm: (cell: ZoneCell) => Candidate | undefined
  readonly reject?: ZoneRejectionSink
}

function acceptedCandidate(candidate: Candidate, cell: ZoneCell, rule: ZoneRule, lot?: Frontage): Candidate {
  if (lot || !rule.gridPeriod || !rule.feature.endsWith('-block')) return candidate
  return { ...candidate, item: gridPavement(candidate.item, cell, rule.gridPeriod) }
}

function regularCandidate(cell: ZoneCell, rule: ZoneRule, ruleIndex: number, boundary: ZoneBoundary, context: PlacementContext): Candidate | undefined {
  const { lots, constrain, reject } = context
  const lot = rule.gridPeriod && FEATURE_LAYOUTS[rule.feature].gridAligned ? lots?.(cell, rule) : undefined
  if (lot === false) return
  if (lot === 'site') {
    if (reject) rejectZoneCell(reject, cell, rule.feature, lot)
    return
  }
  const sample = makeCandidate(cell, rule, ruleIndex, boundary.edge, lot)
  if (sample === 'density') {
    if (reject) rejectZoneCell(reject, cell, rule.feature, sample, lot)
    return
  }
  if (!sample) return
  const item = featherZoneFringe(sample.item, cell, boundary.shared)
  const candidate = constrain(item === sample.item ? sample : { ...sample, x: item.x, y: item.y, item }, reject)
  return candidate && acceptedCandidate(candidate, cell, rule, lot)
}

function* collectCandidates(index: ZoneCellIndex, cells: Iterable<ZoneCell>, context: PlacementContext) {
  const { definitions, marina, farm } = context
  const nearby = new ZonePointIndex<Candidate>()
  const candidates: Candidate[] = []
  // The catalog bounds the query window. Only the candidates inside it
  // can block a placement, so a rocky slope need not search for houses.
  let largest = 0
  const add = (candidate: Candidate) => {
    largest = Math.max(largest, candidate.spacing)
    candidates.push(candidate)
    nearby.add(candidate)
  }
  let visited = 0
  for (const cell of cells) {
    visited++
    if (visited % CELLS_PER_SLICE === 0) yield
    const zone = definitions[cell.kind]
    if (!zone) continue
    const harbor = marina?.(cell)
    if (harbor) add(harbor)
    const boundary = zoneBoundary(index, cell)
    const rules = zone.select ? zone.select(cell, boundary.edge, index) : zone.rules
    const paint = zone.densityWeight ? { ...cell, density: cell.density * zone.densityWeight(cell) } : cell
    rules.forEach((rule, ruleIndex) => {
      if (rule.feature === 'farmstead') {
        const candidate = farm(cell)
        if (candidate) add(candidate)
        return
      }
      const candidate = regularCandidate(paint, rule, ruleIndex, boundary, context)
      if (candidate) add(candidate)
    })
  }
  return { nearby, candidates, largest }
}

export interface ZonePlacement {
  itemsIn(bounds: WorldBounds): readonly ZoneItem[]
  all(): readonly ZoneItem[]
  steps(bounds?: WorldBounds): Generator<void, readonly ZoneItem[], void>
}

interface ZonePlacementOptions {
  readonly environmentId: TrackEnvironmentId
  readonly roadClearance?: number
}

interface ZonePlacementInput extends ZonePlacementOptions {
  readonly zones: SceneryZones
  readonly geometry: TrackGeometry
  readonly trees: readonly Vector2[]
  readonly scenery: readonly Vector2[]
}

function farmCandidate(cell: ZoneCell): Candidate | undefined {
  const { rule, index } = PASTURE_FARMSTEAD
  const candidate = makeCandidate({ ...cell, density: MAX_ZONE_DENSITY }, rule, index, false)
  return candidate === 'density' ? undefined : candidate
}

function observedContext(
  index: ZoneCellIndex, context: PlacementContext, reject: ZoneRejectionSink, bounds?: WorldBounds,
): PlacementContext {
  const report: ZoneRejectionSink = bounds ? event => { if (inside(event, bounds)) reject(event) } : reject
  // Re-run the cached site search for each review so its observations belong to this pass.
  const farm = farmsteadPlacement(index, farmCandidate, candidate => context.constrain(candidate, report), report)
  return { ...context, farm, reject: report }
}

function* winningCandidates(
  candidates: readonly Candidate[], fits: (candidate: Candidate) => boolean, bounds?: WorldBounds, reject?: ZoneRejectionSink,
) {
  const winners: Candidate[] = []
  let visited = 0
  for (const candidate of candidates) {
    visited++
    if (visited % CANDIDATES_PER_SLICE === 0) yield
    if (!inside(candidate, bounds)) continue
    if (fits(candidate)) winners.push(candidate)
    else if (reject) {
      const { kind, feature, x, y } = candidate.item
      reject({ kind, feature, x, y, reason: 'spacing' })
    }
  }
  return winners
}

function createZonePlanner(
  { zones, geometry, trees, scenery, environmentId, roadClearance = ZONE_ROAD_CLEARANCE }: ZonePlacementInput, reject?: ZoneRejectionSink,
): ZonePlacement['steps'] | undefined {
  const catalog = ZONE_CATALOGS[environmentId]
  if (!catalog) return
  const { definitions, streets, maxSpacing } = catalog
  const city = environmentId === 'cityscape'
  const index = zoneCellIndex(zones)
  const road = { sample: zoneRoadLookup(geometry.path), offset: roadClearance - ZONE_ROAD_CLEARANCE }
  const lots = streets ? streetLots(geometry, road) : undefined
  const winnerReach = maxSpacing + maxSpacing
  const neighborReach = Math.max(winnerReach * MAX_CROWD_GROWTH, city ? STREET_JOIN_REACH : 0)
  // Filler items can see a building whose own spacing needs one more ring.
  const fillLots = city || environmentId === 'kids-room'
  const spacingReach = (fillLots ? winnerReach + winnerReach : winnerReach) + ZONE_FRINGE_REACH
  const obstacles = authoredZoneObstacles(trees, scenery, environmentId)
  const constrain = constrainCandidates(geometry.path.terrainSurface, obstacles, road)
  const marina = city ? marinaCandidates(geometry.path, obstacles) : undefined
  const farm = farmsteadPlacement(index, farmCandidate, constrain)
  const context: PlacementContext = { definitions, lots, constrain, marina, farm }
  return function* (bounds?: WorldBounds) {
    // An item competes only with nearby candidates. Crowd scaling and street joins
    // query nearby winners, whose own placement needs a second margin.
    const winnerBounds = bounds && outset(bounds, neighborReach)
    const cells = winnerBounds ? index.inBounds(outset(winnerBounds, spacingReach)) : index.cells
    const pass = reject ? observedContext(index, context, reject, bounds) : context
    const { nearby, candidates, largest } = yield* collectCandidates(index, cells, pass)
    const fits = fillLots ? yield* streetSpacing(candidates, nearby, largest)
      : (candidate: Candidate) => survivesLocalSpacing(candidate, nearby, largest)
    const winners = yield* winningCandidates(candidates, fits, winnerBounds, pass.reject)
    const visible = bounds ? winners.filter(candidate => inside(candidate, bounds)) : winners
    const items = fitSpectators(visible, winners, constrain, road, largest).sort(comparePaintOrder)
    if (environmentId === 'desert') return dressDesert(items, winners, geometry)
    return city ? joinCityPavements(items, winners) : items
  }
}

function createPlacement(input: ZonePlacementInput, reject?: ZoneRejectionSink): ZonePlacement {
  const plan = createZonePlanner(input, reject)
  const finish = (bounds?: WorldBounds): readonly ZoneItem[] => {
    if (!plan) return EMPTY_PLAN
    const work = plan(bounds)
    let step = work.next()
    while (!step.done) step = work.next()
    return step.value
  }
  return {
    itemsIn: finish, all: () => finish(),
    *steps(bounds) { return plan ? yield* plan(bounds) : EMPTY_PLAN },
  }
}

export function createZonePlacement(
  zones: SceneryZones, geometry: TrackGeometry, trees: readonly Vector2[], scenery: readonly Vector2[], environment: TrackEnvironmentId | ZonePlacementOptions = 'grass',
): ZonePlacement {
  const options = typeof environment === 'string' ? { environmentId: environment } : environment
  return createPlacement({ zones, geometry, trees, scenery, ...options })
}

/** Observe failed placement trials in the same world window as the plan. */
export function createReviewedZonePlacement(input: ZonePlacementInput, reject: ZoneRejectionSink): ZonePlacement {
  return createPlacement(input, reject)
}

export function planZones(
  zones: SceneryZones, geometry: TrackGeometry, trees: readonly Vector2[], scenery: readonly Vector2[], environmentId: TrackEnvironmentId = 'grass',
): readonly ZoneItem[] {
  return zones.length ? createZonePlacement(zones, geometry, trees, scenery, environmentId).all() : EMPTY_PLAN
}
