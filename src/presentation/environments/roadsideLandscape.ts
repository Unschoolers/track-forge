import { ROAD_GEOMETRY, TAU } from '@/domain/config'
import type { Track, Vector2 } from '@/domain/model'
import type { TerrainSurface } from '@/domain/terrain/terrainSurface'
import { sceneryScale, TREE_SIZE, type SceneryFacing } from '@/domain/track/sceneryTransform'
import { normalizeTrackEnvironmentId, type SceneryProp, type SceneryPropKind, type TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { createGroundTileRandom } from './groundTexture'
import { getTrackEnvironment } from './index'
import {
  distanceToLandscapeSegmentSquared, LANDSCAPE_CELL_SIZE, LandscapeGrid, type LandscapeSegment,
  landscapePocketDepth, landscapeRoadGrid, landscapeSegment, nearestLandscapeRoad,
} from './roadsideLandscapeIndex'
import type { TrackEnvironmentDefinition } from './types'

type LandscapeTrack = Partial<Pick<Track, 'environmentId' | 'trees' | 'scenery'>>
type Random = () => number

interface Footprint {
  readonly position: Vector2
  readonly radius: number
}

interface Patch {
  readonly priority: number
  readonly members: readonly Planting[]
}

interface Planting extends Footprint {
  readonly prop: SceneryProp
  readonly priority: number
}

interface Site {
  readonly position: Vector2
  readonly priority: number
  readonly random: Random
}

type NearestRoad = NonNullable<ReturnType<typeof nearestLandscapeRoad>>
type RoadGrid = ReturnType<typeof landscapeRoadGrid>
type IsClear = (footprint: Footprint) => boolean
type PreparePatch = (props: readonly SceneryProp[], priority: number) => Patch | undefined

const EMPTY_SCENERY: readonly SceneryProp[] = []
const LANDSCAPE_REACH = 229
const MEADOW_REACH = 188
const RADIUS_RATIO = .5
const SHOULDER_BUFFER = 8
const ROAD_CLEARANCE = ROAD_GEOMETRY.edgeWidth * RADIUS_RATIO + SHOULDER_BUFFER
const RAMP_CLEARANCE = 111
const START_CLEARANCE = 150
const DRAFT_START_CLEARANCE = 62
const SHORE_CLEARANCE = 13
const FOOTPRINT_GAP = 6
const BASE_SITE_CLEARANCE = 68
const CITY_SITE_CLEARANCE = 104
const SITE_SALT = 0x313c6d
const WORLD_CELL_HASH = { column: 73_856_093, row: 19_349_663 }
const FULL_TURN_DEGREES = 360
const HALF_TURN_DEGREES = 180
const QUARTER_TURN_DEGREES = 90
const CITY_ROTATION_STEP = 15
const DENSITY_BY_ENVIRONMENT = { grass: 1, desert: .8, cityscape: .53, 'kids-room': .61 }
const OUTSIDE_BEND_WEIGHT = .31
const VERGE_DENSITY = {
  contourX: 235, contourY: 310, contourWarp: .8, warpY: 180, pocketY: 280, pocketX: 255,
  midpoint: .5, amplitude: .25, floor: .23, range: .66, curve: 1.6,
}
const WILD_LAYOUT = {
  anchorScaleRange: .31,
  firstOffset: 47, firstRange: 27, firstScaleRange: .18,
  secondOffset: 57, secondRange: 29, secondScaleRange: .16,
  spreadAngle: 1.65, spreadRange: 1.1,
}
const UPRIGHT_LEAN: Partial<Record<SceneryPropKind, number>> = {
  'desert-cactus': 11, 'kids-blocks': 18, 'kids-teddy': 11, 'kids-dinosaur': 14,
}
const CITY_LAYOUT = {
  setback: 103, setbackRange: 28, frontageOffset: 38, frontageRange: 32,
  shelterScale: .78, shelterScaleRange: .18, blockScale: .8, blockScaleRange: .23,
  sideChance: .5, houseChance: .68, binChance: .34, binOffset: 68, binScale: .68,
}
const POCKET = { reach: 150, density: .42, companionOffset: 56, pairSize: 2, snap: 4 }
const POCKET_PROPS = {
  desert: { anchor: 'desert-cactus', scale: .56, companion: 'desert-boulder', companionScale: .53 },
  cityscape: { anchor: 'city-bus-stop', scale: .51, companion: 'city-trash-bin', companionScale: .68 },
  'kids-room': { anchor: 'kids-top', scale: .55, companion: 'kids-crayons', companionScale: .51 },
} as const
const MEADOW_VERGE = {
  innerLimit: 30, outerLimit: 98,
  setback: 76, setbackRange: 11, satelliteOffset: 40, satelliteRange: 12, satelliteSetback: 14,
  farSatelliteSpacing: .86, farSatelliteSetback: 20, snap: 4,
  scale: .42, scaleRange: .12, satelliteScale: .41, shrubChance: .36, leftChance: .5, density: .18,
  straightDensity: .59, bendDensityRange: .41, bendScale: 4,
}

interface WildPatchProfile {
  readonly anchors: readonly [SceneryPropKind, ...SceneryPropKind[]]
  readonly satellites: readonly [SceneryPropKind, ...SceneryPropKind[]]
  readonly anchorScale: number
  readonly satelliteScale: number
  readonly extraChance: number
}

const WILD_PATCHES: Record<Exclude<TrackEnvironmentId, 'cityscape'>, WildPatchProfile> = {
  grass: {
    anchors: ['grass-shrub', 'grass-wildflowers', 'grass-shrub', 'grass-shrub', 'grass-wildflowers', 'grass-shrub'],
    satellites: ['grass-wildflowers', 'grass-shrub', 'grass-wildflowers'],
    anchorScale: .65,
    satelliteScale: .49,
    extraChance: .71,
  },
  desert: {
    anchors: ['desert-cactus', 'desert-rock-cluster', 'desert-cactus', 'desert-cactus', 'desert-rock-cluster'],
    satellites: ['desert-rock-cluster', 'desert-cactus'],
    anchorScale: .81,
    satelliteScale: .52,
    extraChance: .38,
  },
  'kids-room': {
    anchors: ['kids-blocks', 'kids-teddy', 'kids-crayons', 'kids-blocks', 'kids-dinosaur', 'kids-book'],
    satellites: ['kids-crayons', 'kids-blocks', 'kids-top', 'kids-book'],
    anchorScale: .67,
    satelliteScale: .49,
    extraChance: .28,
  },
}

function modelRadius(radius: number, scale: number): number {
  // The circumscribed disc contains the whole sprite regardless of rotation.
  return radius * scale * Math.SQRT2
}

function addFootprint(grid: LandscapeGrid<Footprint>, position: Vector2, radius: number): void {
  grid.add({ position, radius }, position, position, radius)
}

function overlaps(a: Footprint, b: Footprint): boolean {
  const dx = a.position.x - b.position.x
  const dy = a.position.y - b.position.y
  const reach = a.radius + b.radius + FOOTPRINT_GAP
  return dx * dx + dy * dy < reach * reach
}

function authoredFootprints(track: LandscapeTrack, geometry: TrackGeometry, scenery: TrackEnvironmentDefinition['scenery']): LandscapeGrid<Footprint> {
  const grid = new LandscapeGrid<Footprint>()
  for (const tree of track.trees ?? []) addFootprint(grid, tree, modelRadius(TREE_SIZE * RADIUS_RATIO, sceneryScale(tree)))
  for (const prop of track.scenery ?? []) {
    const art = scenery[prop.kind]
    if (art) addFootprint(grid, prop, modelRadius(art.radius, sceneryScale(prop)))
  }
  const startClearance = geometry.path.closed || geometry.finish ? START_CLEARANCE : DRAFT_START_CLEARANCE
  addFootprint(grid, geometry.start.position, startClearance)
  if (geometry.finish) addFootprint(grid, geometry.finish.position, START_CLEARANCE)
  return grid
}

function waterBanks(surface: TerrainSurface): LandscapeGrid<LandscapeSegment> {
  const banks = new LandscapeGrid<LandscapeSegment>()
  for (const { kind, points } of surface.visualContours ?? surface.contours) {
    if (kind !== 'water') continue
    for (const [index, start] of points.entries()) {
      const end = points[(index + 1) % points.length]
      if (end) banks.add(landscapeSegment(start, end), start, end)
    }
  }
  return banks
}

function clearanceTest(track: LandscapeTrack, geometry: TrackGeometry, road: RoadGrid, scenery: TrackEnvironmentDefinition['scenery']): IsClear {
  const occupied = authoredFootprints(track, geometry, scenery)
  const surface = geometry.path.terrainSurface
  const banks = waterBanks(surface)
  return footprint => {
    const { position, radius } = footprint
    if (occupied.some(position, radius + FOOTPRINT_GAP, other => overlaps(footprint, other))) return false
    if (surface.materialAt(position) === 'water') return false
    const bankReach = radius + SHORE_CLEARANCE
    if (banks.some(position, bankReach, bank => distanceToLandscapeSegmentSquared(position, bank) < bankReach * bankReach)) return false
    return !road.some(position, radius + RAMP_CLEARANCE, segment => {
      const reach = radius + (segment.structured ? RAMP_CLEARANCE : ROAD_CLEARANCE)
      return distanceToLandscapeSegmentSquared(position, segment) < reach * reach
    })
  }
}

function siteAt(column: number, row: number): Site {
  const random = createGroundTileRandom(Math.imul(column, WORLD_CELL_HASH.column) + Math.imul(row, WORLD_CELL_HASH.row), SITE_SALT)
  const x = (column + random()) * LANDSCAPE_CELL_SIZE
  const y = (row + random()) * LANDSCAPE_CELL_SIZE
  return { position: { x, y }, priority: random(), random }
}

function vergeDensity({ x, y }: Vector2): number {
  // Two broad intersecting fields leave connected open ground between clusters.
  const { contourX, contourY, contourWarp, warpY, pocketY, pocketX, midpoint, amplitude, floor, range, curve } = VERGE_DENSITY
  const contour = Math.sin(x / contourX + y / contourY + contourWarp * Math.sin(y / warpY))
  const pockets = Math.sin(y / pocketY - x / pocketX)
  const cover = midpoint + amplitude * (contour + pockets)
  return floor + range * cover ** curve
}

function choose<T>(values: readonly [T, ...T[]], random: Random): T {
  return values[Math.floor(random() * values.length)] ?? values[0]
}

function propAt(position: Vector2, kind: SceneryPropKind, scale: number, rotation: number, facing?: SceneryFacing): SceneryProp {
  return { ...position, kind, scale, rotation, ...(facing ? { facing } : {}) }
}

function wildProp(position: Vector2, kind: SceneryPropKind, scale: number, random: Random): SceneryProp {
  const rotation = random()
  const lean = UPRIGHT_LEAN[kind]
  return propAt(position, kind, scale, lean
    ? (FULL_TURN_DEGREES + lean * (rotation / RADIUS_RATIO - 1)) % FULL_TURN_DEGREES
    : rotation * FULL_TURN_DEGREES)
}

function angleOffset({ x, y }: Vector2, angle: number, distance: number): Vector2 {
  return { x: x + Math.cos(angle) * distance, y: y + Math.sin(angle) * distance }
}

function wildPatch({ position, random }: Site, profile: WildPatchProfile): readonly SceneryProp[] {
  const layout = WILD_LAYOUT
  const anchor = wildProp(position, choose(profile.anchors, random), profile.anchorScale + random() * layout.anchorScaleRange, random)
  const heading = random() * TAU
  const firstSize = layout.firstOffset + random() * layout.firstRange
  const secondSpread = layout.spreadAngle + random() * layout.spreadRange
  const first = wildProp(angleOffset(position, heading, firstSize), choose(profile.satellites, random),
    profile.satelliteScale + random() * layout.firstScaleRange, random)
  if (random() > profile.extraChance) return [anchor, first]
  const second = wildProp(angleOffset(position, heading + secondSpread, layout.secondOffset + random() * layout.secondRange),
    choose(profile.satellites, random), profile.satelliteScale + random() * layout.secondScaleRange, random)
  return [anchor, first, second]
}

function meadowVerge({ position, random }: Site, { distance, outward, tangent }: NearestRoad): readonly SceneryProp[] {
  const layout = MEADOW_VERGE
  const snap = (coordinate: number) => Math.round(coordinate / layout.snap) * layout.snap
  const move = layout.setback + random() * layout.setbackRange - distance
  // Pull low plants up to the verge. Quantize the offset so tiny resampling
  // differences during road edits leave nearby arrangements in place.
  const anchor = {
    x: snap(position.x + outward.x * move),
    y: snap(position.y + outward.y * move),
  }
  const span = (layout.satelliteOffset + random() * layout.satelliteRange) * (random() < layout.leftChance ? -1 : 1)
  const companionAt = (along: number, setback: number): Vector2 => ({
    x: snap(anchor.x + tangent.x * along + outward.x * setback),
    y: snap(anchor.y + tangent.y * along + outward.y * setback),
  })
  const kind = random() < layout.shrubChance ? 'grass-shrub' : 'grass-wildflowers'
  return [
    wildProp(anchor, kind, layout.scale + random() * layout.scaleRange, random),
    wildProp(companionAt(span, layout.satelliteSetback), 'grass-wildflowers', layout.satelliteScale, random),
    wildProp(companionAt(-span * layout.farSatelliteSpacing, layout.farSatelliteSetback), 'grass-wildflowers', layout.satelliteScale, random),
  ]
}

function composePatch(site: Site, road: NearestRoad, environment: TrackEnvironmentId): readonly SceneryProp[] {
  if (environment === 'cityscape') return road.distance >= CITY_SITE_CLEARANCE ? cityPatch(site, road) : EMPTY_SCENERY
  if (environment === 'grass' && road.distance < MEADOW_VERGE.outerLimit) {
    return road.distance >= MEADOW_VERGE.innerLimit ? meadowVerge(site, road) : EMPTY_SCENERY
  }
  return road.distance >= BASE_SITE_CLEARANCE ? wildPatch(site, WILD_PATCHES[environment]) : EMPTY_SCENERY
}

// The normal points away from the street on both verges, independent
// of whether the course is driven forwards or in reverse.
function towardStreet({ x, y }: Vector2): SceneryFacing {
  if (Math.abs(x) > Math.abs(y)) return x > 0 ? 'west' : 'east'
  return y > 0 ? 'north' : 'south'
}

function cityPatch({ position, random }: Site, { outward, tangent }: NearestRoad): readonly SceneryProp[] {
  const heading = Math.atan2(tangent.y, tangent.x) * HALF_TURN_DEGREES / Math.PI
  const curb = tangent.x * outward.y - tangent.y * outward.x < 0 ? heading : heading + HALF_TURN_DEGREES
  const frontageDegrees = Math.round(curb / CITY_ROTATION_STEP) * CITY_ROTATION_STEP
  const frontage = frontageDegrees * Math.PI / HALF_TURN_DEGREES
  // At an open end the nearest point can be diagonally behind a shelter.
  // Align the whole group to its curb, including the building behind it.
  const facing = towardStreet({ x: Math.sin(frontage), y: -Math.cos(frontage) })
  const layout = CITY_LAYOUT
  const setback = layout.setback + random() * layout.setbackRange
  const along = (layout.frontageOffset + random() * layout.frontageRange) * (random() < layout.sideChance ? 1 : -1)
  const behind = angleOffset(angleOffset(position, frontage - QUARTER_TURN_DEGREES * Math.PI / HALF_TURN_DEGREES, setback), frontage, along)
  const shelter = propAt(position, 'city-bus-stop', layout.shelterScale + random() * layout.shelterScaleRange, 0, facing)
  const block = propAt(behind, random() < layout.houseChance ? 'city-house' : 'city-building',
    layout.blockScale + random() * layout.blockScaleRange, 0, facing)
  if (random() > layout.binChance) return [shelter, block]
  const bin = angleOffset(position, frontage, Math.sign(-along) * layout.binOffset)
  return [shelter, block, propAt(bin, 'city-trash-bin', layout.binScale, 0, facing)]
}

function preparePatch(props: readonly SceneryProp[], priority: number, scenery: TrackEnvironmentDefinition['scenery'], clear: IsClear): Patch | undefined {
  const members: Planting[] = []
  for (const [index, prop] of props.entries()) {
    const art = scenery[prop.kind]
    if (!art) continue
    const planting = { position: prop, radius: modelRadius(art.radius, sceneryScale(prop)), prop, priority }
    if (clear(planting) && !members.some(member => overlaps(planting, member))) members.push(planting)
    else if (index === 0) return undefined
  }
  return members.length ? { priority, members } : undefined
}

function trimCrowdedPatches(patches: readonly Patch[]): readonly SceneryProp[] {
  const index = new LandscapeGrid<Planting>()
  for (const { members } of patches) {
    for (const member of members) index.add(member, member.position, member.position, member.radius)
  }
  const props: SceneryProp[] = []
  for (const { priority, members } of patches) {
    // Compare against candidate footprints, independent of traversal and prior acceptance.
    // Adding an obstacle can therefore only change groups in its immediate neighborhood.
    const visible = members.filter(member => !index.some(member.position, member.radius + FOOTPRINT_GAP,
      other => other.priority < priority && overlaps(member, other)))
    if (visible[0] === members[0]) for (const member of visible) props.push(member.prop)
  }
  return props.sort((a, b) => a.x - b.x || a.y - b.y)
}

function meadowBendDensity(curvature: number): number {
  const { straightDensity, bendDensityRange, bendScale } = MEADOW_VERGE
  return straightDensity + Math.min(1, curvature * bendScale) * bendDensityRange
}

function snapPocketPosition(coordinate: number): number {
  const snapped = Math.round(coordinate / POCKET.snap) * POCKET.snap
  return snapped === 0 ? 0 : snapped
}

function pocketAtSite(site: Site, nearest: NearestRoad, road: RoadGrid, environment: keyof typeof POCKET_PROPS, prepare: PreparePatch): Patch | undefined {
  const { position, priority } = site
  const { distance, outward, tangent } = nearest
  if (priority >= POCKET.density || distance < ROAD_CLEARANCE || distance >= POCKET.reach) return undefined
  const depth = landscapePocketDepth(road, position, outward, POCKET.reach)
  if (!depth) return undefined
  const move = (depth - distance) * RADIUS_RATIO
  const center = { x: snapPocketPosition(position.x + outward.x * move), y: snapPocketPosition(position.y + outward.y * move) }
  const profile = POCKET_PROPS[environment]
  const facing = environment === 'cityscape' ? towardStreet(outward) : undefined
  const anchor = propAt(center, profile.anchor, profile.scale, 0, facing)
  const dominant = Math.abs(tangent.x) >= Math.abs(tangent.y) ? tangent.x : tangent.y
  const span = Math.sign(dominant) * POCKET.companionOffset
  for (const side of [-1, 1]) {
    const companion = { x: snapPocketPosition(center.x + tangent.x * span * side), y: snapPocketPosition(center.y + tangent.y * span * side) }
    const patch = prepare([anchor, propAt(companion, profile.companion, profile.companionScale, 0, facing)], priority)
    if (patch?.members.length === POCKET.pairSize) return patch
  }
  return undefined
}

function landscapeAtSite(site: Site, road: RoadGrid, reach: number, environment: TrackEnvironmentId, prepare: PreparePatch): Patch | undefined {
  const meadow = environment === 'grass'
  const accentWeight = meadow ? MEADOW_VERGE.density : 0
  const density = DENSITY_BY_ENVIRONMENT[environment] * vergeDensity(site.position)
  if (site.priority >= Math.max(density + OUTSIDE_BEND_WEIGHT + accentWeight, POCKET.density)) return undefined
  const nearest = nearestLandscapeRoad(road, site.position, reach)
  if (!nearest) return undefined
  if (!meadow) {
    const pocket = pocketAtSite(site, nearest, road, environment, prepare)
    if (pocket) return pocket
  }
  const verge = nearest.distance < MEADOW_VERGE.outerLimit ? accentWeight : 0
  const bendDensity = meadow ? meadowBendDensity(nearest.curvature) : 1
  if (site.priority >= (density + verge) * bendDensity + nearest.outsideTurn * OUTSIDE_BEND_WEIGHT) return undefined
  const props = composePatch(site, nearest, environment)
  return props.length ? prepare(props, site.priority) : undefined
}

/** Build a cosmetic verge plan from compiled geometry and authored obstacles.
 * World cells supply the seed across lighting, camera and route-length changes. */
export function buildRoadsideLandscape(track: LandscapeTrack, geometry: TrackGeometry): readonly SceneryProp[] {
  if (!geometry.path.points[1]) return EMPTY_SCENERY
  const environment = normalizeTrackEnvironmentId(track.environmentId)
  const { scenery } = getTrackEnvironment(environment)
  const road = landscapeRoadGrid(geometry.path)
  const clear = clearanceTest(track, geometry, road, scenery)
  const prepare: PreparePatch = (props, priority) => preparePatch(props, priority, scenery, clear)
  const reach = environment === 'grass' ? MEADOW_REACH : LANDSCAPE_REACH
  const patches: Patch[] = []
  for (const { column, row } of road.surroundingCells(Math.ceil(reach / LANDSCAPE_CELL_SIZE))) {
    const site = siteAt(column, row)
    const patch = landscapeAtSite(site, road, reach, environment, prepare)
    if (patch) patches.push(patch)
  }
  return trimCrowdedPatches(patches)
}
