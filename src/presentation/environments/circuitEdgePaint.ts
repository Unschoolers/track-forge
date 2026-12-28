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
  day: 'rgba(244,237,215,.84)',
  night: 'rgba(181,193,194,.60)',
  wetNight: 'rgba(181,193,194,.88)',
} as const

export function usesCircuitEdgePaint(path: RoadPath, environment: TrackEnvironmentId, snow = false): boolean {
  return path.closed && !path.splits?.length && !snow && (environment === 'grass' || environment === 'desert')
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

/** Use the same cross sections as the pavement so the paint joins through bends. */
export function circuitEdgeStrips(path: RoadPath) {
  const blocked = junctionMarkingMask(path)
  return (quad: RoadRibbonQuad): readonly CircuitEdgeStrip[] => {
    if (!isGroundLevelAsphalt(quad.from) || quad.to.structure !== 'surface') return []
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
  const color = night && wet ? PAINT.wetNight : night ? PAINT.night : PAINT.day
  return (context: CanvasRenderingContext2D, quads: readonly RoadRibbonQuad[]): void => {
    // Adjacent strips share one fill so they do not antialias separately.
    context.beginPath()
    for (const quad of quads) appendCircuitEdges(context, strips(quad))
    context.fillStyle = color
    context.fill()
  }
}
