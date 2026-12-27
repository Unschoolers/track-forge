import type { Vector2 } from '@/domain/model'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import type { RoadRibbonQuad } from './roadRibbonQuads'
import type { BridgePaintCommand } from './bridgeMaterials'
import { SNOW_REPEAT_WORLD_SIZE } from './snowGround'

interface SnowTheme {
  readonly toe: string
  readonly crown: string
  readonly width: number
  readonly variation: number
  readonly lee: number
  readonly rail: number
  readonly trail: number
  readonly slopeExposure: number
}

export const DAY_SNOW_THEMES: Readonly<Record<TrackEnvironmentId, SnowTheme>> = {
  grass: { toe: 'rgba(87,112,124,.67)', crown: 'rgba(238,249,252,.92)', width: .19, variation: .48, lee: .95, rail: 0xe4f2f5, trail: 0x36566f, slopeExposure: .56 },
  desert: { toe: 'rgba(131,115,101,.70)', crown: 'rgba(252,246,235,.94)', width: .23, variation: .70, lee: .50, rail: 0xf6eee0, trail: 0x635b59, slopeExposure: .68 },
  cityscape: { toe: 'rgba(70,92,105,.73)', crown: 'rgba(231,240,244,.93)', width: .17, variation: .29, lee: .91, rail: 0xe1f2fa, trail: 0x394d5e, slopeExposure: .50 },
  'kids-room': { toe: 'rgba(103,124,163,.62)', crown: 'rgba(252,249,255,.95)', width: .17, variation: .53, lee: .83, rail: 0xf1edff, trail: 0x4b5278, slopeExposure: .66 },
}

const SIDES = [[0, 1, 3, 2], [3, 2, 0, 1]] as const

function windRelief({ x, y }: Vector2): number {
  return Math.sin(x * .033 + y * .047) * .52
    + Math.sin(x * .079 - y * .041) * .32
    + Math.sin(x * .119 + y * .135) * .16
}

function driftWidth(point: Vector2, theme: SnowTheme, side: number): number {
  return theme.width * (1 + windRelief(point) * theme.variation) * (side === 0 ? 1 : theme.lee)
}

function appendBerm(context: CanvasRenderingContext2D, quad: RoadRibbonQuad, theme: SnowTheme, fraction: number): void {
  for (const [side, [a, b, c, d]] of SIDES.entries()) {
    const start = quad.road[a], end = quad.road[b]
    const startInside = quad.road[c], endInside = quad.road[d]
    const u = fraction * driftWidth(start, theme, side), v = fraction * driftWidth(end, theme, side)
    context.moveTo(start.x, start.y)
    context.lineTo(end.x, end.y)
    context.lineTo(end.x + (endInside.x - end.x) * v, end.y + (endInside.y - end.y) * v)
    context.lineTo(start.x + (startInside.x - start.x) * u, start.y + (startInside.y - start.y) * u)
    context.closePath()
  }
}

/** Slush and the wind-carved crown follow the ribbon in world coordinates. */
export function paintDaySnowBerms(context: CanvasRenderingContext2D, quads: readonly RoadRibbonQuad[], environment: TrackEnvironmentId): void {
  const theme = DAY_SNOW_THEMES[environment]
  for (const [color, fraction] of [[theme.toe, 1], [theme.crown, .70]] as const) {
    context.beginPath()
    for (const quad of quads) appendBerm(context, quad, theme, fraction)
    context.fillStyle = color
    context.fill()
  }
}

function wheelPathEdge(context: CanvasRenderingContext2D, left: Vector2, right: Vector2, fraction: number, move = false): void {
  const x = left.x + (right.x - left.x) * fraction
  const y = left.y + (right.y - left.y) * fraction
  if (move) context.moveTo(x, y)
  else context.lineTo(x, y)
}

function appendWheelPaths(context: CanvasRenderingContext2D, quad: RoadRibbonQuad, halfWidth: number): void {
  const [a, b, c, d] = quad.road
  const startDrift = windRelief(quad.from), endDrift = windRelief(quad.to)
  for (const center of [.34, .66]) {
    const start = center + startDrift * .045
    const end = center + endDrift * .045
    // Keep a snow-covered center ridge even where the wind shifts a lane.
    const startWidth = Math.min(.14 - Math.abs(startDrift * .045), halfWidth * (1 + startDrift * .46))
    const endWidth = Math.min(.14 - Math.abs(endDrift * .045), halfWidth * (1 + endDrift * .46))
    wheelPathEdge(context, a, d, start - startWidth, true)
    wheelPathEdge(context, b, c, end - endWidth)
    wheelPathEdge(context, b, c, end + endWidth)
    wheelPathEdge(context, a, d, start + startWidth)
    context.closePath()
  }
}

function appendWheelScuff(context: CanvasRenderingContext2D, quad: RoadRibbonQuad): void {
  const { x, y } = quad.from
  const wind = windRelief(quad.from)
  const grain = Math.sin(x * .24 - y * .21) * .65 + Math.sin(x * .13 + y * .31) * .35
  if (Math.abs(grain) < .36) return
  const [a, b, c, d] = quad.road
  const side = grain > 0 ? 1 : -1
  const edge = .5 + side * (.16 + .101 * (1 + wind * .46)) + wind * .045
  const flare = side * (.026 + .087 * Math.abs(grain))
  wheelPathEdge(context, a, d, edge - side * .045, true)
  wheelPathEdge(context, b, c, edge - side * .034)
  wheelPathEdge(context, b, c, edge + flare * .42)
  wheelPathEdge(context, a, d, edge + flare)
  context.closePath()
}

/** Packed snow keeps the road visible through two worn lanes. The wider
 * and narrower cuts give each lane a ragged shoulder and darker center. */
export function paintDaySnowRoad(
  context: CanvasRenderingContext2D, quads: readonly RoadRibbonQuad[], snow: HTMLCanvasElement,
  { origin, extent, environment }: { origin: Vector2; extent: Vector2; environment: TrackEnvironmentId },
): void {
  const pattern = context.createPattern(snow, 'repeat')
  if (!pattern) throw new Error('Could not create packed road snow pattern')
  const scale = SNOW_REPEAT_WORLD_SIZE / snow.width
  pattern.setTransform({ a: scale, d: scale })
  context.save()
  context.globalAlpha = .72
  context.fillStyle = pattern
  context.fillRect(origin.x, origin.y, extent.x, extent.y)
  context.globalCompositeOperation = 'destination-out'
  context.fillStyle = '#000000'
  for (const [opacity, halfWidth] of [[.31, .125], [.60, .071]] as const) {
    context.beginPath()
    for (const quad of quads) appendWheelPaths(context, quad, halfWidth)
    context.globalAlpha = opacity
    context.fill()
  }
  context.beginPath()
  for (const quad of quads) appendWheelScuff(context, quad)
  context.globalAlpha = .46
  context.fill()
  context.restore()
  paintDaySnowBerms(context, quads, environment)
}

export function daySnowRailCap(start: Vector2, end: Vector2, environment: TrackEnvironmentId): BridgePaintCommand {
  return { kind: 'line', start, end, width: 1.3, alpha: .92, color: DAY_SNOW_THEMES[environment].rail }
}
