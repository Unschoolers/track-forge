import type { Vector2 } from '@/domain/model'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import type { RoadRibbonQuad } from './roadRibbonQuads'
import type { BridgePaintCommand } from './bridgeMaterials'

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
  grass: { toe: 'rgba(111,132,145,.67)', crown: 'rgba(232,244,248,.86)', width: .17, variation: .24, lee: 1, rail: 0xe4f2f5, trail: 0x36566f, slopeExposure: .56 },
  desert: { toe: 'rgba(165,146,125,.68)', crown: 'rgba(248,241,231,.88)', width: .19, variation: .53, lee: .58, rail: 0xf6eee0, trail: 0x635b59, slopeExposure: .68 },
  cityscape: { toe: 'rgba(94,112,122,.76)', crown: 'rgba(222,233,238,.88)', width: .19, variation: .11, lee: .92, rail: 0xe1f2fa, trail: 0x394d5e, slopeExposure: .50 },
  'kids-room': { toe: 'rgba(123,144,185,.55)', crown: 'rgba(249,246,255,.93)', width: .15, variation: .34, lee: .88, rail: 0xf1edff, trail: 0x4b5278, slopeExposure: .66 },
}

const SIDES = [[0, 1, 3, 2], [3, 2, 0, 1]] as const

function driftWidth(point: Vector2, theme: SnowTheme, side: number): number {
  const wave = Math.sin(point.x * .035 + point.y * .057) * .73 + Math.sin(point.x * .084 - point.y * .036) * .27
  return theme.width * (1 + wave * theme.variation) * (side === 0 ? 1 : theme.lee)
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

/** A darker slush/shadow toe and bright crown follow the canonical ribbon.
 * Both stay inside the road; world-position variation joins across samples. */
export function paintDaySnowBerms(context: CanvasRenderingContext2D, quads: readonly RoadRibbonQuad[], environment: TrackEnvironmentId): void {
  const theme = DAY_SNOW_THEMES[environment]
  for (const [color, fraction] of [[theme.toe, 1], [theme.crown, .68]] as const) {
    context.beginPath()
    for (const quad of quads) appendBerm(context, quad, theme, fraction)
    context.fillStyle = color
    context.fill()
  }
}

export function daySnowRailCap(start: Vector2, end: Vector2, environment: TrackEnvironmentId): BridgePaintCommand {
  return { kind: 'line', start, end, width: 1.3, alpha: .92, color: DAY_SNOW_THEMES[environment].rail }
}
