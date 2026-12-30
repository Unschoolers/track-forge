import { WORLD_ELEVATION } from '@/domain/config'
import { clamp } from '@/domain/geometry/math'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import type { Vector2 } from '@/domain/model'
import { tangentAt, type RoadPath } from '@/domain/track/pathBuilder'
import { WORLD_LIGHTING } from '@/phaser/rendering/lighting'
import { TERRACE_SHEET } from './terraceBrush'
import { ZONE_ROAD_CLEARANCE, zoneRoadLookup } from './zonePlacementConstraints'

const HALF = .5
const SINGLE_GRADE = WORLD_ELEVATION.levelHeight / WORLD_ELEVATION.roadSlopeRun
const CUT = { step: 2, attempts: 2, shoulder: 2, probe: 82, far: 112, rise: 10, inset: 1, maximum: 53, turn: .3, taper: .4 }
// The cut is as deep as the full road-facing wall. Leave clearance
// beyond its rim for terrain displacement in every camera direction.
const FACE = { depth: 1.5, reserve: .3 }
const BREAKS = { x: .035, y: .042, cross: .067, drift: .135 }
const RADIUS = HALF * FACE.depth + FACE.reserve
const FILTER = { extent: 3, center: 4, total: 16, taper: 12, min: 4 }

interface Surface {
  anchor(x: number, y: number): Vector2 & { project(cx: number, cy: number): void }
}

// The material boundary is a fixed point on the plateau. Bind its triangle
// once, even for a shoulder whose lift happens to be zero.
export class CutPoint {
  readonly shadeU: number
  private readonly anchor: ReturnType<Surface['anchor']> | undefined
  readonly x: number
  readonly y: number
  crestX: number
  crestY: number
  bottomX: number
  bottomY: number
  exposure: number

  constructor(foot: Vector2, private readonly normal: Vector2, readonly width: number, surface?: Surface) {
    const sun = WORLD_LIGHTING.sunShadowDirection
    const shade = clamp(HALF - HALF * (normal.x * sun.x + normal.y * sun.y), 0, 1)
    this.shadeU = (TERRACE_SHEET.shade + shade * TERRACE_SHEET.range) / TERRACE_SHEET.width
    this.exposure = width ? 1 : 0
    this.x = foot.x
    this.y = foot.y
    this.bottomX = this.x
    this.bottomY = this.y
    this.crestX = foot.x + normal.x * width * FACE.depth
    this.crestY = foot.y + normal.y * width * FACE.depth
    if (width) this.anchor = surface?.anchor(this.crestX, this.crestY)
  }

  project(cx: number, cy: number): void {
    if (!this.width) return
    if (this.anchor) {
      this.anchor.project(cx, cy)
      this.crestX = this.anchor.x
      this.crestY = this.anchor.y
    }
    // Keep the foot on the shoulder. Only when looking over the back of
    // the hill does the plateau occlude the face from the bottom up.
    const behind = (cx - this.x) * this.normal.x + (cy - this.y) * this.normal.y
    if (behind <= 0 && this.exposure === 1) return
    const depth = this.width * FACE.depth
    if (behind >= depth) {
      this.exposure = 0
      this.bottomX = this.crestX
      this.bottomY = this.crestY
      return
    }
    const hidden = Math.max(0, behind) / depth
    this.exposure = 1 - hidden
    this.bottomX = this.x + (this.crestX - this.x) * hidden
    this.bottomY = this.y + (this.crestY - this.y) * hidden
  }
}

export interface RoadCut {
  readonly a: CutPoint
  readonly b: CutPoint
  readonly left: number
  readonly right: number
  readonly index: number
}

interface Probe {
  readonly foot: Vector2
  readonly normal: Vector2
  space: number
  readonly width: number
}

function offset(origin: Vector2, normal: Vector2, distance: number): Vector2 {
  return { x: origin.x + normal.x * distance, y: origin.y + normal.y * distance }
}

interface Side {
  readonly path: RoadPath
  readonly road: ReturnType<typeof zoneRoadLookup>
  readonly sign: number
  readonly rough: boolean
  readonly surface: Surface | undefined
}

// Only a direct two-level rise has both slope contributions at this point.
// A road on top, a bridge, or a single terrace gets no additional face.
function exposedRise(path: RoadPath, index: number, point: Vector2): number {
  const surface = path.terrainSurface
  if (surface.gradeAt(point, 'road') <= SINGLE_GRADE) return 0
  return clamp((surface.heightAt(point) - path.roadSurface.at(index).height) / CUT.rise, 0, 1)
}

function clearRadius(road: Side['road'], foot: Vector2, normal: Vector2, room: number): number {
  let radius = clamp(room, 0, CUT.maximum * RADIUS)
  // On a bend another arm can cut across the swept region obliquely.
  // Shrink the circle towards the foot until it clears all shoulders.
  for (let i = 0; i < CUT.attempts; i++) {
    const clearance = road(offset(foot, normal, radius)).distance - ZONE_ROAD_CLEARANCE
    if (clearance >= radius) return radius / RADIUS
    radius = Math.max(0, clearance - CUT.inset)
  }
  return 0
}

function probe({ path, road, sign, rough }: Side, index: number): Probe {
  const center = path.points[index]
  if (!center) throw new Error('Missing road sample')
  const tangent = tangentAt(path, index)
  const normal = { x: -sign * tangent.y, y: sign * tangent.x }
  const distance = ZONE_ROAD_CLEARANCE + CUT.shoulder
  const foot = offset(center, normal, distance)
  const far = offset(center, normal, CUT.far)
  const empty = { foot, normal, space: 0, width: 0 }
  if (center.structure !== 'surface') return empty
  const near = exposedRise(path, index, offset(center, normal, CUT.probe))
  const rise = near === 1 ? near : Math.max(near, exposedRise(path, index, far))
  if (!rise || road(foot).distance < ZONE_ROAD_CLEARANCE) return empty
  // A nearby return lane or splitter shares the ridge. Narrow both sides
  // before they meet, reserving room for the moving lip.
  const room = (CUT.far + road(far).distance) * HALF - distance - CUT.inset
  const space = clearRadius(road, foot, normal, room)
  if (!rough) return { foot, normal, space, width: space * rise }
  const step = Math.sin(foot.x * BREAKS.x + foot.y * BREAKS.y) + Math.sin((foot.x - foot.y) * BREAKS.cross)
  return { foot, normal, space, width: space * rise * (1 - BREAKS.drift * (1 + step)) }
}

// Where two inward normals converge, their offset edges would cross at
// the local turn radius. Leave room for the projected edge of the plateau.
function limitBend(a: Probe, b: Probe, sign: number): void {
  const dx = b.foot.x - a.foot.x, dy = b.foot.y - a.foot.y
  const forward = sign * (dx * a.normal.y - dy * a.normal.x)
  const turn = dx * (a.normal.x - b.normal.x) + dy * (a.normal.y - b.normal.y)
  if (forward > 0 && turn <= 0) return
  const limit = forward > 0 ? CUT.turn * (dx * dx + dy * dy) / turn : 0
  a.space = Math.min(a.space, limit)
  b.space = Math.min(b.space, limit)
}

function rim(probes: Probe[], index: number, { path: { closed }, surface }: Side): CutPoint {
  const sample = probes[index]
  if (!sample) throw new Error('Missing roadside sample')
  const { foot, normal, space } = sample
  let sum = 0
  for (let i = -FILTER.extent; i <= FILTER.extent; i++) {
    const at = closed ? (index + i + probes.length) % probes.length : index + i
    const neighbor = probes[at]
    if (!neighbor) continue
    sum += Math.min(neighbor.width, neighbor.space) * (FILTER.center - Math.abs(i))
  }
  const width = Math.min(space, sum / FILTER.total)
  return new CutPoint(foot, normal, width < FILTER.min ? 0 : width, surface)
}

// Limit the slope of the rim on either side of a pinch point. A short
// overlap carries the limit through the seam of a closed road.
function taper(probes: Probe[], closed: boolean, direction: number): void {
  const count = probes.length
  const overlap = closed ? Math.min(count, FILTER.taper) : 0
  let last: Probe | undefined
  for (let i = -overlap; i < count; i++) {
    const sample = probes[(count + (direction > 0 ? i : count - i - 1)) % count]
    if (sample && last) {
      const distance = Math.hypot(last.foot.x - sample.foot.x, last.foot.y - sample.foot.y)
      sample.space = Math.min(sample.space, last.space + CUT.taper * distance)
    }
    last = sample
  }
}

function sampleSide(side: Side): CutPoint[] {
  const { path } = side
  const probes: Probe[] = []
  for (let i = 0; i < path.points.length; i += CUT.step) probes.push(probe(side, i))
  for (const [i, a] of probes.entries()) {
    const b = probes[i + 1] ?? (path.closed ? probes[0] : undefined)
    if (b) limitBend(a, b, side.sign)
  }
  taper(probes, path.closed, 1)
  taper(probes, path.closed, -1)
  return probes.map((_, i) => rim(probes, i, side))
}

function clearEndpoint(point: CutPoint, side: Side): boolean {
  return point.width > 0 || side.road(point).distance >= ZONE_ROAD_CLEARANCE
}

function appendSide(cuts: RoadCut[], side: Side): void {
  const { path } = side
  const rimPoints = sampleSide(side)
  const { period, width, inset } = TERRACE_SHEET
  const repeats = Math.max(1, Math.round(path.totalLength / period))
  for (const [i, a] of rimPoints.entries()) {
    const b = rimPoints[i + 1] ?? (path.closed ? rimPoints[0] : undefined)
    if (!b || (!a.width && !b.width)) continue
    if (!clearEndpoint(a, side) || !clearEndpoint(b, side)) continue
    const row = Math.floor(i * repeats / rimPoints.length)
    const start = Math.ceil(row * rimPoints.length / repeats)
    const steps = Math.ceil((row + 1) * rimPoints.length / repeats) - start
    const left = (inset + period * (i - start) / steps) / width
    cuts.push({ a, b, index: i, left, right: left + period / steps / width })
  }
}

export function roadCuts(path: RoadPath, environment: TrackEnvironmentId, surface?: Surface): RoadCut[] {
  const cuts: RoadCut[] = []
  if (!path.terrainSurface.visualLevelTwoContours?.length) return cuts
  const road = zoneRoadLookup(path)
  const rough = environment === 'grass' || environment === 'desert'
  for (const arm of [path, ...(path.splits?.map(split => split.path) ?? [])]) {
    for (const sign of [-1, 1]) appendSide(cuts, { path: arm, road, sign, rough, surface })
  }
  return cuts
}
