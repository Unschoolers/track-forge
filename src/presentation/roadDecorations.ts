import { ROAD_GEOMETRY } from '@/domain/config'
import type { TrackPoint } from '@/domain/model'
import type { RoadPathPoint } from '@/domain/track/pathBuilder'
import type { RoadDecoration } from '@/domain/track/roadDecoration'
import { buildRoadRibbon, type RoadRibbonSample, type TrackGeometry } from '@/domain/track/trackGeometry'
import { junctionMarkingMask } from './crossingPresentation'
import type { WorldBounds } from './environments/groundTexture'
import type { PlaceCone } from './courseCones'
import { CONE_STAMP_OFFSET, type DecorationPolygon, RoadStamp, STAMPS } from './roadDecorationArt'

const MARK_RADIUS = 52
const HALF = 0.5
const MINIMUM_SAMPLES = 2
const CURB = { offset: 31, width: 9.8, inset: 27, seamWidth: 1.3, seam: 0x341e27,
  panelLength: 12, cycle: 2, red: 0xf1463b, redNight: 0xc6393c }
const HIGHWAY = { edge: 32, edgeWidth: 1.8, lane: 11, laneWidth: 1.7, dash: 18, repeat: 36 }

export interface DecorationMark {
  readonly bounds: WorldBounds
  readonly polygons: readonly DecorationPolygon[]
}

function treatment(point: RoadPathPoint, points: readonly TrackPoint[]): RoadDecoration | undefined {
  return point.structure === 'surface' ? points[point.segment]?.decoration : undefined
}

export function roadDecorationReplacesStripe(point: RoadPathPoint, points: readonly TrackPoint[]): boolean {
  const kind = treatment(point, points)
  return !!kind && kind !== 'curbs' && !kind.startsWith('cones')
}

function mark(stamp: RoadStamp): DecorationMark {
  const { x, y } = stamp.sample.center
  // Includes the signal housing, cone shadows and the furthest outline on bends.
  const bounds = { left: x - MARK_RADIUS, right: x + MARK_RADIUS, top: y - MARK_RADIUS, bottom: y + MARK_RADIUS }
  return { bounds, polygons: stamp.polygons }
}

function band(from: RoadStamp, to: RoadStamp, x: number, width: number, color: number): void {
  const a = x - width * HALF, b = x + width * HALF
  from.polygons.push({
    points: [from.point([a,0]), from.point([b,0]), to.point([b,0]), to.point([a,0])],
    color, alpha: 0.93,
  })
}

function stripes(from: RoadStamp, to: RoadStamp, kind: 'highway' | 'curbs'): void {
  const distance = from.sample.center.distance
  const red = from.night ? CURB.redNight : CURB.red
  for (const side of [-1, 1]) {
    if (kind === 'curbs') {
      band(from, to, CURB.offset * side, CURB.width, Math.floor(distance / CURB.panelLength) % CURB.cycle ? red : from.white)
      band(from, to, CURB.inset * side, CURB.seamWidth, CURB.seam)
    } else {
      band(from, to, HIGHWAY.edge * side, HIGHWAY.edgeWidth, from.yellow)
      if (distance % HIGHWAY.repeat < HIGHWAY.dash) band(from, to, HIGHWAY.lane * side, HIGHWAY.laneWidth, from.white)
    }
  }
}

interface Layout {
  readonly geometry: TrackGeometry
  readonly night: boolean
  readonly blocked: ReturnType<typeof junctionMarkingMask>
  readonly marks: DecorationMark[]
  readonly placeCone?: PlaceCone | undefined
}

function placeCones(place: PlaceCone, stamp: RoadStamp, kind: RoadDecoration): void {
  const heading = Math.atan2(stamp.sample.tangent.y, stamp.sample.tangent.x)
  const reverse = stamp.direction < 0 ? Math.PI : 0
  const rotation = Math.PI * HALF + heading + reverse
  if (kind !== 'cones-right') place(stamp.point([-CONE_STAMP_OFFSET, 0]), rotation)
  if (kind !== 'cones-left') place(stamp.point([CONE_STAMP_OFFSET, 0]), rotation)
}

function stampAt(layout: Layout, sample: RoadRibbonSample): RoadStamp {
  return new RoadStamp(sample, layout.geometry.start.reversed ? -1 : 1, layout.night)
}

function drawSection(layout: Layout, first: number, end: number, kind: RoadDecoration): void {
  const { geometry, marks, blocked } = layout
  const ribbon = geometry.ribbon
  const stripe = kind === 'curbs' || kind === 'highway'
  const samples = end - first
  const step = geometry.path.totalLength / (geometry.path.closed ? ribbon.length : ribbon.length - 1)
  const count = stripe ? samples : Math.max(1, Math.round(samples * step / STAMPS[kind].spacing))
  for (let i = 0; i < count; i++) {
    const index = first + (stripe ? i : Math.floor((i + HALF) * samples / count))
    const sample = ribbon[index]
    const next = ribbon[(index + 1) % ribbon.length]
    if (!sample || !next || blocked(sample.center, next.center, ROAD_GEOMETRY.surfaceWidth)) continue
    const stamp = stampAt(layout, sample)
    if (layout.placeCone && kind.startsWith('cones')) {
      placeCones(layout.placeCone, stamp, kind)
      continue
    }
    if (stripe) stripes(stamp, stampAt(layout, next), kind)
    else STAMPS[kind].draw(stamp, i)
    marks.push(mark(stamp))
  }
}

const ARROW = { offset: 16, portion: 0.25, width: 12, rise: 8, depth: 5, gap: 11, alpha: 0.93 }

function directionMark(sample: RoadRibbonSample, direction: number, night: boolean): DecorationMark {
  const stamp = new RoadStamp(sample, direction, night)
  const { width, rise, depth, gap, alpha } = ARROW
  for (const y of [0, gap]) {
    stamp.polygons.push({ color: y ? stamp.yellow : stamp.white, alpha, points: [
      stamp.point([-width, y - rise]), stamp.point([0, y]), stamp.point([width, y - rise]),
      stamp.point([width, y - rise - depth]), stamp.point([0, y - depth]), stamp.point([-width, y - rise - depth]),
    ] })
  }
  return mark(stamp)
}

function junctionMarks(geometry: TrackGeometry, night: boolean): DecorationMark[] {
  const marks: DecorationMark[] = []
  const direction = geometry.start.reversed ? -1 : 1
  for (const arm of geometry.path.splits ?? []) {
    for (const [road, start, end] of [
      [geometry.ribbon, arm.entryIndex, arm.exitIndex],
      [buildRoadRibbon(arm.path), 0, arm.path.points.length - 1],
    ] as const) {
      const inset = Math.min(ARROW.offset, Math.round((end - start) * ARROW.portion))
      const first = road[start + inset]
      const last = road[end - inset]
      if (first && last) marks.push(directionMark(first, direction, night), directionMark(last, direction, night))
    }
  }
  return marks
}

/** Resolve only during a road rebuild. The geometry cache intentionally ignores cosmetics. */
export function buildRoadDecorations(
  geometry: TrackGeometry, points: readonly TrackPoint[], night: boolean,
  placeCone?: PlaceCone | undefined,
): readonly DecorationMark[] {
  const { path, ribbon } = geometry
  const marks = junctionMarks(geometry, night)
  if (!points.some(point => point.decoration) || ribbon.length < MINIMUM_SAMPLES) return marks
  const layout: Layout = { geometry, night, blocked: junctionMarkingMask(path), marks, placeCone }
  const limit = path.closed ? ribbon.length : ribbon.length - 1
  for (let first = 0; first < limit;) {
    const point = ribbon[first]?.center
    if (!point) break
    let end = first + 1
    while (end < limit && ribbon[end]?.center.segment === point.segment) end++
    const kind = treatment(point, points)
    if (kind) drawSection(layout, first, end, kind)
    first = end
  }
  return layout.marks
}
