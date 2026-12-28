import { ROAD_GEOMETRY } from '@/domain/config'
import type { Vector2 } from '@/domain/model'
import type { RoadPath, RoadPathPoint } from '@/domain/track/pathBuilder'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { junctionMarkingMask } from '@/presentation/crossingPresentation'
import type { RoadRibbonQuad } from './roadRibbonQuads'

const WIDTH = 1.65
const INSET = 1.25
const HALF = .5
const MIDPOINT = INSET + WIDTH * HALF
const PAINT = {
  day: { color: 0xf4edd7, alpha: .84 },
  night: { color: 0xb5c1c2, alpha: .60 },
  wetNight: { color: 0xb5c1c2, alpha: .88 },
} as const

// Decoration follows the environment, not save-file age, route topology or weather.
export function usesCircuitEdgePaint(environment: TrackEnvironmentId): boolean {
  return environment === 'grass' || environment === 'desert'
}

export function circuitEdgePaintStyle(night: boolean, wet = false): { color: number; alpha: number } {
  return night && wet ? PAINT.wetNight : night ? PAINT.night : PAINT.day
}

export function circuitEdgePaintColor(night: boolean, wet = false): string {
  const { color, alpha } = circuitEdgePaintStyle(night, wet)
  return `rgba(${color >> 16},${(color >> 8) & 255},${color & 255},${alpha})`
}

export function isGroundLevelAsphalt(point: RoadPathPoint): boolean {
  return point.surface === 'street' && point.structure === 'surface'
}

function fromEdge(outer: Vector2, opposite: Vector2, offset: number): Vector2 {
  const fraction = offset / ROAD_GEOMETRY.surfaceWidth
  return { x: outer.x + (opposite.x - outer.x) * fraction, y: outer.y + (opposite.y - outer.y) * fraction }
}

type CircuitEdgeStrip = RoadRibbonQuad['road']

function buildStrip(road: RoadRibbonQuad['road'], left: boolean, blocked: ReturnType<typeof junctionMarkingMask>): CircuitEdgeStrip | undefined {
  const [leftStart, leftEnd, rightEnd, rightStart] = road
  const start = left ? leftStart : rightStart, end = left ? leftEnd : rightEnd
  const oppositeStart = left ? rightStart : leftStart, oppositeEnd = left ? rightEnd : leftEnd
  if (blocked(fromEdge(start, oppositeStart, MIDPOINT), fromEdge(end, oppositeEnd, MIDPOINT), WIDTH)) return undefined
  return [
    fromEdge(start, oppositeStart, INSET),
    fromEdge(end, oppositeEnd, INSET),
    fromEdge(end, oppositeEnd, INSET + WIDTH),
    fromEdge(start, oppositeStart, INSET + WIDTH),
  ]
}

const SPLIT_CLEARANCE = 20

function addMouthPoints(points: Set<RoadPathPoint>, path: RoadPath, index: number): void {
  const count = path.points.length
  for (let offset = -SPLIT_CLEARANCE; offset <= SPLIT_CLEARANCE; offset++) {
    const raw = index + offset
    const point = path.points[path.closed ? ((raw % count) + count) % count : raw]
    if (point) points.add(point)
  }
}

/** Keep both the main and alternate pavement free of paint at the overlapping forks. */
export function circuitEdgePaintMouths(path: RoadPath): ReadonlySet<RoadPathPoint> {
  const points = new Set<RoadPathPoint>()
  for (const arm of path.splits ?? []) {
    addMouthPoints(points, path, arm.entryIndex)
    addMouthPoints(points, path, arm.exitIndex)
    addMouthPoints(points, arm.path, 0)
    addMouthPoints(points, arm.path, arm.path.points.length - 1)
  }
  return points
}

/** Use the same cross sections as the pavement so the paint joins through bends. */
export function circuitEdgeStrips(path: RoadPath) {
  const blocked = junctionMarkingMask(path)
  const mouths = circuitEdgePaintMouths(path)
  return (quad: Pick<RoadRibbonQuad, 'from' | 'to' | 'road'>): readonly CircuitEdgeStrip[] => {
    if (!isGroundLevelAsphalt(quad.from) || quad.to.structure !== 'surface') return []
    if (mouths.has(quad.from) || mouths.has(quad.to)) return []
    const left = buildStrip(quad.road, true, blocked)
    const right = buildStrip(quad.road, false, blocked)
    if (left && right) return [left, right]
    if (left) return [left]
    return right ? [right] : []
  }
}

function appendCircuitEdges(target: CanvasRenderingContext2D, strips: readonly CircuitEdgeStrip[]): void {
  for (const [a, b, c, d] of strips) {
    target.moveTo(a.x, a.y)
    target.lineTo(b.x, b.y)
    target.lineTo(c.x, c.y)
    target.lineTo(d.x, d.y)
    target.closePath()
  }
}

export function createCircuitEdgePainter(path: RoadPath, night: boolean, wet = false) {
  const strips = circuitEdgeStrips(path)
  // Keep the stripe visible through the wet overlay without redrawing it over reflections.
  const color = circuitEdgePaintColor(night, wet)
  return (context: CanvasRenderingContext2D, quads: readonly RoadRibbonQuad[]): void => {
    // Adjacent strips share one fill so they do not antialias separately.
    context.beginPath()
    for (const quad of quads) appendCircuitEdges(context, strips(quad))
    context.fillStyle = color
    context.fill()
  }
}
