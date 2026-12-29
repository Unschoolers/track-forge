import { ROAD_GEOMETRY } from '@/domain/config'
import type { Vector2 } from '@/domain/model'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { roadBlendCss } from './roadBlendColor'
import { roadColorsForEnvironment } from './roadMaterials'
import type { RoadRibbonQuad } from './roadRibbonQuads'

const SIDE_PIXELS = 64
const WIDTH = 14
const GUTTER_PIXELS = 8
const OUTER = WIDTH * (SIDE_PIXELS - GUTTER_PIXELS) / SIDE_PIXELS
const PAVEMENT_INSET = -.5
const MIN_SEGMENT = .001
const RIGHT_END = 2
const RIGHT_START = 3
const SIDES = [[0, 1, 1, 0], [RIGHT_START, RIGHT_END, -1, SIDE_PIXELS]] as const
const NOMINAL_REPEAT = 256
const BASE_EDGE = (ROAD_GEOMETRY.edgeWidth - ROAD_GEOMETRY.surfaceWidth) / SIDES.length

/** Build the inverse shoreline once per track, preserving islands and holes. */
export function shoulderLandClip(geometry: TrackGeometry, verge = WIDTH - BASE_EDGE): Path2D | undefined {
  const water = geometry.path.terrainSurface.contours.filter(contour => contour.kind === 'water')
  if (!water.length || !geometry.ribbon.length) return undefined
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
  for (const { center } of geometry.ribbon) {
    left = Math.min(left, center.x)
    right = Math.max(right, center.x)
    top = Math.min(top, center.y)
    bottom = Math.max(bottom, center.y)
  }
  const margin = ROAD_GEOMETRY.edgeWidth / SIDES.length + verge
  const clip = new Path2D()
  clip.rect(left - margin, top - margin, right - left + margin * SIDES.length, bottom - top + margin * SIDES.length)
  for (const { points } of water) {
    const first = points[0]
    if (!first) continue
    clip.moveTo(first.x, first.y)
    for (const point of points) clip.lineTo(point.x, point.y)
    clip.closePath()
  }
  return clip
}

// The ribbon already provides the shared normal at every join.
function offset(quad: RoadRibbonQuad, i: 0 | 1 | typeof RIGHT_END | typeof RIGHT_START, amount: number): Vector2 {
  const point = quad.road[i]
  const outer = quad.edge[i]
  const ratio = amount / BASE_EDGE
  return { x: point.x + (outer.x - point.x) * ratio, y: point.y + (outer.y - point.y) * ratio }
}

// Extend base and material fills into the preceding sample. Otherwise two
// antialiased, touching edges leave a thread of the layer below every 6 units.
const MAX_JOIN_FRACTION = .5
const TRANSLUCENT_JOIN_COVERAGE = 2
function traceRoadPolygon(context: CanvasRenderingContext2D, [a, b, c, d]: RoadRibbonQuad['road'],
  join?: RoadRibbonQuad, coverage = 1): void {
  const overlap = join && join.from.distance > 0 && coverage > 0
    ? Math.min(MAX_JOIN_FRACTION, coverage / Math.max(coverage, join.to.distance - join.from.distance)) : 0
  const dx = join ? (join.to.x - join.from.x) * overlap : 0
  const dy = join ? (join.to.y - join.from.y) * overlap : 0
  context.beginPath()
  context.moveTo(a.x - dx, a.y - dy)
  context.lineTo(b.x, b.y)
  context.lineTo(c.x, c.y)
  context.lineTo(d.x - dx, d.y - dy)
  context.closePath()
}

export function fillRoadPolygon(context: CanvasRenderingContext2D, polygon: RoadRibbonQuad['road'], join?: RoadRibbonQuad, coverage = 1): void {
  traceRoadPolygon(context, polygon, join, coverage)
  context.fill()
}

/** Erase the covered fractions and add the new premultiplied colors. The
 * complementary coverage weights keep antialiased joins evenly translucent. */
export function replaceRoadPolygon(context: CanvasRenderingContext2D, quad: RoadRibbonQuad, origin: Vector2, size: number): void {
  context.save()
  traceRoadPolygon(context, quad.edge, quad, TRANSLUCENT_JOIN_COVERAGE)
  context.clip()
  context.clearRect(origin.x, origin.y, size, size)
  context.globalCompositeOperation = 'lighter'
  context.fillRect(origin.x, origin.y, size, size)
  context.restore()
}

function paintPair(context: CanvasRenderingContext2D, quad: RoadRibbonQuad, pattern: CanvasPattern, repeat: number, scale: number): void {
  const dx = quad.to.x - quad.from.x, dy = quad.to.y - quad.from.y
  const length = Math.hypot(dx, dy)
  if (length <= MIN_SEGMENT) return
  const tx = dx / length, ty = dy / length
  const phase = quad.from.distance % repeat
  const ax = -ty * WIDTH / SIDE_PIXELS, ay = tx * WIDTH / SIDE_PIXELS
  for (const [start, end, sign, origin] of SIDES) {
    const point = quad.road[start]
    pattern.setTransform({
      a: ax * sign, b: ay * sign, c: tx * scale, d: ty * scale,
      e: point.x + origin * ax - tx * phase, f: point.y + origin * ay - ty * phase,
    })
    context.fillStyle = pattern
    fillRoadPolygon(context, [
      offset(quad, start, PAVEMENT_INSET), offset(quad, end, PAVEMENT_INSET),
      offset(quad, end, OUTER), offset(quad, start, OUTER),
    ])
  }
}

/** Both shoulders go below all lanes, so crossing arms retain their pavement. */
export function paintRoadShoulders(context: CanvasRenderingContext2D, items: readonly RoadRibbonQuad[],
  strip: HTMLCanvasElement, loopLength?: number, land?: Path2D): void {
  if (strip.width !== SIDE_PIXELS * SIDES.length || strip.height <= 0) throw new Error('Unexpected road shoulder strip dimensions')
  const pattern = context.createPattern(strip, 'repeat')
  if (!pattern) throw new Error('Could not create a road shoulder pattern')
  const repeat = loopLength && loopLength > 0 ? loopLength / Math.max(1, Math.round(loopLength / NOMINAL_REPEAT)) : NOMINAL_REPEAT
  if (land) {
    context.save()
    context.clip(land, 'evenodd')
  }
  for (const quad of items) {
    if (quad.from.structure !== 'surface' || quad.to.structure !== 'surface') continue
    paintPair(context, quad, pattern, repeat, repeat / strip.height)
  }
  if (land) context.restore()
}

/** The uncovered shoulder is especially visible at night. Share the exact
 * endpoint colors across neighboring samples to avoid bands on the verge. */
export function roadEdgeStyle(context: CanvasRenderingContext2D, quad: RoadRibbonQuad, environment: TrackEnvironmentId, night: boolean) {
  const key = night ? 'nightEdge' : 'edge'
  const { from, to, blend } = quad
  if (!blend) return roadColorsForEnvironment(quad.surface, environment)[key]
  const gradient = context.createLinearGradient(from.x, from.y, to.x, to.y)
  const length = to.distance - from.distance
  gradient.addColorStop(0, roadBlendCss(blend, length, environment, key, 0))
  gradient.addColorStop(1, roadBlendCss(blend, length, environment, key, 1))
  return gradient
}

/** A recessed outer strip and a narrow bevel frame the inclined pavement.
 * Both stay inside the existing shoulder, fading to zero at each terrace. */
export function paintGradeShoulder(context: CanvasRenderingContext2D, quad: RoadRibbonQuad,
  environment: TrackEnvironmentId, night: boolean): void {
  if (quad.from.structure !== 'surface' || quad.to.structure !== 'surface' || Math.abs(quad.grade) < 0.015) return
  const edge = roadEdgeStyle(context, quad, environment, night)
  const amount = Math.min(1, Math.abs(quad.grade) / Math.atan(0.25))
  context.save()
  context.globalAlpha = amount * 0.78
  for (const [start, end] of SIDES) {
    context.fillStyle = 'rgba(12,17,24,0.76)'
    fillRoadPolygon(context, [quad.road[start], quad.road[end], quad.edge[end], quad.edge[start]])
    context.fillStyle = edge
    fillRoadPolygon(context, [
      offset(quad, start, 1), offset(quad, end, 1), offset(quad, end, 4.5), offset(quad, start, 4.5),
    ])
    context.fillStyle = night ? 'rgba(206,224,255,0.32)' : 'rgba(255,247,218,0.65)'
    fillRoadPolygon(context, [
      offset(quad, start, 1), offset(quad, end, 1), offset(quad, end, 2), offset(quad, start, 2),
    ])
  }
  context.restore()
}
