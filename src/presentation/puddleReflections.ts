import { ROAD_GEOMETRY } from '@/domain/config'
import type { Vector2 } from '@/domain/model'
import type { RoadRibbonSample } from '@/domain/track/trackGeometry'
import type { ZoneItem } from './environments/zoneItem'
import type { ScenerySpriteKind } from '@/presentation/environments/sceneryBitmapArt'

export interface ReflectionSource extends Vector2 {
  readonly kind: ScenerySpriteKind
  readonly size: number
  readonly rotation: number
  readonly mirrored?: boolean
}

type Reflector = ReflectionSource | ZoneItem

export interface PuddleReflection {
  readonly source: Reflector
  readonly center: Vector2
  /** Canvas affine transform: reflect perpendicular to the roadside, retain along-road detail. */
  readonly matrix: readonly [number, number, number, number]
}

const CELL = 192
const HALF = .5
const HALF_ROAD = ROAD_GEOMETRY.surfaceWidth * HALF
const COMPRESSION = .65
// The closest row may sit a full sidewalk and forecourt behind the curb.
// Keep its reflected footprint on the originating side of the road.
const FORECOURT = HALF_ROAD * HALF
const ZONE_HALF_SPAN = .55
const PROP_REACH = 1.5
const key = (x: number, y: number) => `${x}:${y}`

function indexRoad(ribbon: readonly RoadRibbonSample[]): Map<string, RoadRibbonSample[]> {
  const cells = new Map<string, RoadRibbonSample[]>()
  for (const sample of ribbon) {
    const cell = key(Math.floor(sample.center.x / CELL), Math.floor(sample.center.y / CELL))
    const items = cells.get(cell)
    if (items) items.push(sample)
    else cells.set(cell, [sample])
  }
  return cells
}

interface NearestRoadCandidate {
  distance: number
  sample?: RoadRibbonSample
}

function considerRoadBucket(source: Reflector, samples: readonly RoadRibbonSample[], best: NearestRoadCandidate): void {
  for (const sample of samples) {
    const distance = (source.x - sample.center.x) ** 2 + (source.y - sample.center.y) ** 2
    if (distance >= best.distance) continue
    best.distance = distance
    best.sample = sample
  }
}

function nearestRoad(source: Reflector, cells: Map<string, RoadRibbonSample[]>): RoadRibbonSample | undefined {
  const radius = HALF_ROAD + ('feature' in source ? source.size + FORECOURT : source.size * PROP_REACH)
  const best: NearestRoadCandidate = { distance: radius * radius }
  for (let y = Math.floor((source.y - radius) / CELL); y <= Math.floor((source.y + radius) / CELL); y++) {
    for (let x = Math.floor((source.x - radius) / CELL); x <= Math.floor((source.x + radius) / CELL); x++) {
      considerRoadBucket(source, cells.get(key(x, y)) ?? [], best)
    }
  }
  return best.sample
}

/** Stylized top-down mirror about the nearest asphalt edge, not a shadow or
 * screen-space duplicate. The mask later clips the projection to wet asphalt. */
export function projectPuddleReflection(source: Reflector, sample: RoadRibbonSample): PuddleReflection | undefined {
  if (sample.surface !== 'street' || sample.center.structure !== 'surface') return undefined
  const { x: nx, y: ny } = sample.normal
  const lateral = (source.x - sample.center.x) * nx + (source.y - sample.center.y) * ny
  if (Math.abs(lateral) < HALF_ROAD) return undefined
  const zone = 'feature' in source
  const compression = zone ? Math.min(COMPRESSION, ROAD_GEOMETRY.surfaceWidth * ZONE_HALF_SPAN / source.size) : COMPRESSION
  const k = 1 + compression
  const gap = Math.abs(lateral) - HALF_ROAD
  const depth = zone ? Math.min(gap * compression, HALF_ROAD * ZONE_HALF_SPAN) : gap * compression
  const offset = -Math.sign(lateral) * (gap + depth)
  const center = { x: source.x + nx * offset, y: source.y + ny * offset }
  return { source, center, matrix: [1 - k * nx * nx, -k * nx * ny, -k * nx * ny, 1 - k * ny * ny] }
}

export function planPuddleReflections(ribbon: readonly RoadRibbonSample[], sources: readonly Reflector[]): PuddleReflection[] {
  if (!sources.length) return []
  const cells = indexRoad(ribbon)
  const result: PuddleReflection[] = []
  for (const source of sources) {
    const sample = nearestRoad(source, cells)
    const reflection = sample && projectPuddleReflection(source, sample)
    if (reflection) result.push(reflection)
  }
  return result
}

/** Top-down reflection of the actual roadside pole, projected inward from
 * the asphalt edge. This is separate from the lamp's additive light halo. */
export function lampMirrorSegment(position: Vector2, roadAnchor: Vector2, height: number): { base: Vector2; tip: Vector2 } {
  const dx = roadAnchor.x - position.x, dy = roadAnchor.y - position.y
  const distance = Math.max(.001, Math.hypot(dx, dy))
  const x = dx / distance, y = dy / distance
  // roadAnchor is eight units from the centre line. Mirror the fixture
  // inward from the road edge rather than projecting a light blob at it.
  const edge = HALF_ROAD - 8
  const base = { x: roadAnchor.x - x * edge, y: roadAnchor.y - y * edge }
  const length = height * 1.7
  return { base, tip: { x: base.x + x * length, y: base.y + y * length } }
}
