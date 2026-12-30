import { TAU, WORLD_ELEVATION } from '@/domain/config'
import { clamp } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/model'
import type { TerrainContour } from '@/domain/terrain/terrainSurface'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import type { RoadPath } from '@/domain/track/roadPathTypes'
import { createGroundTileRandom } from './groundTexture'
import { ZONE_ROAD_CLEARANCE, zoneRoadLookup } from './zonePlacementConstraints'
import { TERRACE_SHEET } from './terraceBrush'

const SPACING = 11
const MIN_STEPS = 10
const MIN_VERTICES = 3
const NORMAL_RADIUS = 2
const FILTER = { inner: 4, sum: 16 }
const HALF = .5
const CLEARANCE = { shoulder: 16, fade: 62, cut: 53, seed: 51423 }
const BANK = { crest: 26, lift: 16, base: 0 }
const OUTCROP = { crest: 31, lift: 26, base: 5 }
const CLIFF = { probe: 12, crest: 40, toe: -22, straight: .94 }
// The largest flight extends 45 units from the ring, plus 32 of
// projection and up to 30 for the rotated cutout. Reserve the full sweep.
const LEDGE = { meadowToe: -10, toe: -21, fittings: 4, flights: 24, offset: 6, flightRadius: 108 }
const SIZE = { bed: .47, flier: .155, wave: .023, gust: .43, lead: .66, jitter: .59 }

interface Sample extends Vector2 {
  readonly upper: boolean
  readonly cliff: number
  readonly index: number
  readonly heading: number
  readonly mounted: boolean
  readonly flying: boolean
  readonly toeX: number
  readonly toeY: number
  readonly crestX: number
  readonly crestY: number
  readonly lift: number
  readonly base: number
  readonly plant: number
  readonly rotX: number
  readonly rotY: number
  readonly wind: number
  readonly phase: number
  readonly reach: number
}

export interface TerraceSpan {
  readonly a: Sample
  readonly b: Sample
  readonly left: number
  readonly right: number
  readonly top: number
}

function ringPoint(ring: readonly Vector2[], i: number): Vector2 {
  const point = ring[(i + ring.length) % ring.length]
  if (!point) throw new Error('Missing hill contour vertex')
  return point
}

// A short triangular filter rounds the upper level's cell corners. It
// leaves straight reaches in place, including the ring's closing segment.
function rounded(points: Vector2[]): Vector2[] {
  return points.map((point, index) => {
    let x = point.x * FILTER.inner, y = point.y * FILTER.inner
    for (let i = 1; i < FILTER.inner; i++) {
      const before = ringPoint(points, index - i), after = ringPoint(points, index + i)
      const weight = FILTER.inner - i
      x += (before.x + after.x) * weight
      y += (before.y + after.y) * weight
    }
    return { x: x / FILTER.sum, y: y / FILTER.sum }
  })
}

// Step by arc length rather than by the length of the editor's straight runs.
// A whole number of painted repeats closes the ring without a short final panel.
function resample(ring: readonly Vector2[]) {
  const lengths = ring.map(({ x, y }, i) => {
    const end = ringPoint(ring, i + 1)
    return Math.hypot(end.x - x, end.y - y)
  })
  const perimeter = lengths.reduce((sum, length) => sum + length, 0)
  const repeats = Math.max(1, Math.round(perimeter / TERRACE_SHEET.period))
  const steps = Math.max(MIN_STEPS, Math.ceil(perimeter / repeats / SPACING))
  const stride = perimeter / (steps * repeats)
  const points: Vector2[] = []
  let start = 0, index = 0
  for (const length of lengths) {
    const a = ringPoint(ring, index++), b = ringPoint(ring, index)
    while (points.length < steps * repeats && points.length * stride < start + length) {
      const t = (points.length * stride - start) / length
      points.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
    }
    start += length
  }
  return { steps, points: rounded(points), stride }
}

interface Ring extends ReturnType<typeof resample> {
  readonly upper: boolean
  readonly meadow: boolean
  readonly surface: RoadPath['terrainSurface']
  readonly road: ReturnType<typeof zoneRoadLookup>
  readonly random: () => number
}

// Two natural slopes at the same lip distinguish a direct drop from
// a level-two terrace sitting on a level-one shelf.
function directDrop(ring: Ring, point: Vector2, nx: number, ny: number): boolean {
  if (!ring.surface.visualLevelTwoContours?.length) return false
  const inside = { x: point.x + nx * CLIFF.probe, y: point.y + ny * CLIFF.probe }
  return ring.surface.gradeAt(inside, 'natural') > WORLD_ELEVATION.levelHeight / WORLD_ELEVATION.naturalSlopeRun
}

// The solid side is always on the right, including around holes. Use the
// chord length to pull the crest in at tight bends instead of spiking a miter.
function crossSection(ring: Ring, point: Vector2, i: number) {
  const { points, upper, stride, road, meadow } = ring
  const before = ringPoint(points, i - NORMAL_RADIUS), after = ringPoint(points, i + NORMAL_RADIUS)
  const clearance = road(point).distance - ZONE_ROAD_CLEARANCE
  const divisor = stride * NORMAL_RADIUS / HALF
  const dx = (before.y - after.y) / divisor, dy = (after.x - before.x) / divisor
  const direct = directDrop(ring, point, dx, dy)
  const shoulder = direct ? CLEARANCE.cut : CLEARANCE.shoulder
  const width = clamp((clearance - shoulder) / (CLEARANCE.fade + CLEARANCE.shoulder - shoulder), 0, 1)
  const nx = dx * width, ny = dy * width
  const cliff = direct && upper ? clamp((dx * dx + dy * dy - CLIFF.straight) / (1 - CLIFF.straight), 0, 1) : 0
  const crest = upper ? OUTCROP.crest + cliff * (CLIFF.crest - OUTCROP.crest) : BANK.crest
  const edge = meadow ? LEDGE.meadowToe : LEDGE.toe
  const toe = edge + (CLIFF.toe - edge) * cliff
  return { clearance, width, nx, ny, cliff, crest, toe }
}

function sample(ring: Ring, point: Vector2, i: number): Sample {
  const { upper, random, meadow } = ring
  const { x, y } = point
  const { clearance, width, nx, ny, cliff, crest, toe } = crossSection(ring, point, i)
  const { lift, base } = upper ? OUTCROP : BANK
  const reach = SIZE.lead + SIZE.jitter * random()
  const plant = width === 1 && random() < SIZE.bed ? Math.floor(random() * TERRACE_SHEET.last) : -1
  const rotation = TAU * random()
  const phase = TAU * random()
  const insect = plant >= 0 && random() < SIZE.flier
  return {
    upper, cliff: cliff * width, index: i, heading: Math.atan2(-nx, ny),
    mounted: meadow ? plant >= 0 : width === 1 && i % LEDGE.fittings === 0,
    flying: meadow ? insect : clearance >= LEDGE.flightRadius && i % LEDGE.flights === LEDGE.offset,
    rotX: Math.cos(rotation), rotY: Math.sin(rotation),
    x, y, crestX: x + nx * crest, crestY: y + ny * crest,
    toeX: x + nx * toe, toeY: y + ny * toe,
    lift: lift * width, base: base * width, wind: (x + y * SIZE.gust) * SIZE.wave,
    plant, reach, phase,
  }
}

function appendRing(spans: TerraceSpan[], ring: Ring): void {
  const { upper, points, steps } = ring
  const samples = points.map((point, i) => sample(ring, point, i))
  const { inset, period, width, bank, outcrop, height } = TERRACE_SHEET
  const top = (upper ? outcrop : bank) / height
  for (const [i, a] of samples.entries()) {
    const b = samples[(i + 1) % samples.length]
    if (!b || (!a.lift && !b.lift)) continue
    const left = (inset + (i % steps) * period / steps) / width
    spans.push({ a, b, left, right: left + period / steps / width, top })
  }
}

function appendContours(
  spans: TerraceSpan[], contours: readonly TerrainContour[], path: RoadPath, upper: boolean, meadow: boolean,
): void {
  for (const { kind, points } of contours) {
    if (kind !== 'hill' || points.length < MIN_VERTICES) continue
    const first = ringPoint(points, 0)
    const seed = first.x + first.y * WORLD_ELEVATION.cellSize
    const random = createGroundTileRandom(seed, CLEARANCE.seed)
    appendRing(spans, { ...resample(points), upper, meadow, random, surface: path.terrainSurface, road: zoneRoadLookup(path) })
  }
}

export function terrainTerraceSpans(path: RoadPath, environment: TrackEnvironmentId): TerraceSpan[] {
  const terrain = path.terrainSurface
  const spans: TerraceSpan[] = []
  appendContours(spans, terrain.visualContours ?? terrain.contours, path, false, environment === 'grass')
  appendContours(spans, terrain.visualLevelTwoContours ?? [], path, true, environment === 'grass')
  return spans
}
