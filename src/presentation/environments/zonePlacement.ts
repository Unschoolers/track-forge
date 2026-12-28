import { distance } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/geometry/vector2'
import {
  MAX_ZONE_DENSITY, type SceneryZones, ZONE_CELL_SIZE, type ZoneCell, type ZoneKind,
} from '@/domain/track/sceneryZones'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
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

interface ZoneRule {
  readonly feature: ZoneFeature
  readonly chance: number
  readonly edgeChance?: number
  readonly minSize: number
  readonly maxSize: number
  readonly spacing?: number
}

interface FeatureLayout {
  readonly spacing: number
  readonly surface: ZoneSurface
  readonly surfaceReach: number
  readonly rotation: number
  readonly priority: number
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
}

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
}

const RULES = Object.values(ZONE_RULES).flat()
export const MAX_ZONE_ITEM_SIZE = Math.max(...RULES.map(rule => rule.maxSize * (rule.feature === 'crowd' ? MAX_CROWD_GROWTH : 1)))
const MAX_SPACING_RADIUS = Math.max(...RULES.map(rule => rule.maxSize * FEATURE_LAYOUTS[rule.feature].spacing))
const COMBINED_NEIGHBOR_RADII = 2
const WINNER_REACH = COMBINED_NEIGHBOR_RADII * MAX_SPACING_RADIUS
const CROWD_NEIGHBOR_REACH = WINNER_REACH * MAX_CROWD_GROWTH

interface Candidate extends Vector2 {
  readonly item: ZoneItem
  readonly spacing: number
  readonly priority: number
  readonly densityRoll: number
}

function isZoneEdge(cell: ZoneCell, index: ZoneCellIndex): boolean {
  return CARDINAL_CELLS.some(offset => index.kindAt(cell.x + offset.x, cell.y + offset.y) !== cell.kind)
}

function makeCandidate(cell: ZoneCell, rule: ZoneRule, ruleIndex: number, edge: boolean): Candidate | undefined {
  const salt = Math.imul(cell.x, HASH_X) ^ Math.imul(cell.y, HASH_Y) ^ Math.imul(cell.seed, HASH_SEED)
  const random = createGroundTileRandom(ruleIndex, salt)
  const chance = edge ? rule.edgeChance ?? rule.chance : rule.chance
  const densityRoll = random() * MAX_ZONE_DENSITY / (chance * cell.density)
  if (densityRoll >= 1) return undefined
  const { feature } = rule
  const { spacing, rotation, priority } = FEATURE_LAYOUTS[feature]
  const x = cell.x * ZONE_CELL_SIZE + CELL_INSET + random() * CELL_INTERIOR
  const y = cell.y * ZONE_CELL_SIZE + CELL_INSET + random() * CELL_INTERIOR
  const size = rule.minSize + random() * (rule.maxSize - rule.minSize)
  const angle = (random() - HALF) * (rotation + rotation)
  const variant = Math.floor(random() * ATLAS_VARIANTS)
  const phase = random()
  return { x, y, item: { x, y, kind: cell.kind, feature, size, angle, variant, phase }, spacing: size * (rule.spacing ?? spacing), priority: priority + random(), densityRoll }
}

function compareCandidate(a: Candidate, b: Candidate): number {
  return b.priority - a.priority || a.y - b.y || a.x - b.x
}

function survivesLocalSpacing(candidate: Candidate, nearby: ZonePointIndex<Candidate>): boolean {
  for (const blocker of nearby.nearby(candidate, candidate.spacing + MAX_SPACING_RADIUS)) {
    if (compareCandidate(blocker, candidate) < 0 && distance(blocker, candidate) < blocker.spacing + candidate.spacing) return false
  }
  return true
}

function comparePaintOrder(a: ZoneItem, b: ZoneItem): number {
  return FEATURE_LAYOUTS[a.feature].priority - FEATURE_LAYOUTS[b.feature].priority || a.y - b.y || a.x - b.x
}

function constrainCandidates(geometry: TrackGeometry, trees: readonly Vector2[], scenery: readonly Vector2[]) {
  const sampleRoad = zoneRoadLookup(geometry.path)
  const obstacles = authoredZoneObstacles(trees, scenery)
  const terrain = geometry.path.terrainSurface
  return (candidate: Candidate): Candidate | undefined => {
    const { item } = candidate
    const { surface, surfaceReach } = FEATURE_LAYOUTS[item.feature]
    const crowd = item.feature === 'crowd'
    const radius = item.size * (crowd ? CROWD_ART_RADIUS : Math.SQRT1_2)
    const road = sampleRoad(item)
    if (road.distance < ZONE_ROAD_CLEARANCE + radius) return undefined
    if (crowd && road.distance > CROWD_ROAD_LIMIT) return undefined
    if (!allowsZoneSurface(terrain, item, surface, surfaceReach * item.size)) return undefined
    if (overlapsAuthoredZoneObstacle(obstacles, item, radius)) return undefined
    if (item.feature === 'lilies' && candidate.densityRoll > OPEN_WATER_DENSITY && !nearZoneShore(terrain, item)) return undefined
    if (!crowd) return candidate
    return { ...candidate, item: { ...item, angle: Math.atan2(-road.gradient.x, road.gradient.y) } }
  }
}

// Fit a larger group only after all positions have been decided. This keeps painted
// anchors, nearby trees and rocks stable, even where there is no space to grow.
function fitSpectators(
  visible: readonly Candidate[], winners: readonly Candidate[], constrain: ReturnType<typeof constrainCandidates>, geometry: TrackGeometry,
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
    for (const other of occupied.nearby(item, (spacing + MAX_SPACING_RADIUS) * scale)) {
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
  index: ZoneCellIndex, cells: Iterable<ZoneCell>, constrain: ReturnType<typeof constrainCandidates>,
) {
  const nearby = new ZonePointIndex<Candidate>()
  const candidates: Candidate[] = []
  for (const cell of cells) {
    const edge = isZoneEdge(cell, index)
    ZONE_RULES[cell.kind].forEach((rule, ruleIndex) => {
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

function createZonePlanner(zones: SceneryZones, geometry: TrackGeometry, trees: readonly Vector2[], scenery: readonly Vector2[]) {
  const index = zoneCellIndex(zones)
  const constrain = constrainCandidates(geometry, trees, scenery)
  return (bounds?: WorldBounds): readonly ZoneItem[] => {
    // An item competes only with nearby candidates. Crowd scaling additionally
    // queries nearby winners, whose own placement needs a second margin.
    const winnerBounds = bounds && outset(bounds, CROWD_NEIGHBOR_REACH)
    const cells = winnerBounds ? index.inBounds(outset(winnerBounds, WINNER_REACH)) : index.cells
    const { nearby, candidates } = collectCandidates(index, cells, constrain)
    const winners = candidates.filter(candidate => inside(candidate, winnerBounds) && survivesLocalSpacing(candidate, nearby))
    const visible = bounds ? winners.filter(candidate => inside(candidate, bounds)) : winners
    return fitSpectators(visible, winners, constrain, geometry).sort(comparePaintOrder)
  }
}

export function createZonePlacement(
  zones: SceneryZones, geometry: TrackGeometry, trees: readonly Vector2[], scenery: readonly Vector2[],
): ZonePlacement {
  const plan = createZonePlanner(zones, geometry, trees, scenery)
  return { itemsIn: plan, all: () => plan() }
}

export function planZones(
  zones: SceneryZones, geometry: TrackGeometry, trees: readonly Vector2[], scenery: readonly Vector2[],
): readonly ZoneItem[] {
  return zones.length ? createZonePlacement(zones, geometry, trees, scenery).all() : EMPTY_PLAN
}
