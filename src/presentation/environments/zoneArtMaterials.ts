import { TAU } from '@/domain/config'
import { clamp } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/model'
import { geometrySlopeLight, WORLD_LIGHTING } from '@/phaser/rendering/lighting'
import { colorFromHex } from './bitmapTerrainPalette'

export interface ArtEllipse extends Vector2 {
  readonly rx: number
  readonly ry: number
}

const FINISH = {
  matte: { diffuse: .29, sheen: .03 },
  cloth: { diffuse: .39, sheen: .04 },
  skin: { diffuse: .31, sheen: .07 },
  leaf: { diffuse: .53, sheen: .06 },
  stone: { diffuse: .45, sheen: .025 },
  scale: { diffuse: .35, sheen: .09 },
}

const ART_GRADE = {
  day: {
    red: { ambient: 1, separation: .16, highlight: 255 },
    green: { ambient: 1, separation: .04, highlight: 239 },
    blue: { ambient: 1, separation: -.16, highlight: 200 },
  },
  night: {
    red: { ambient: .55, separation: -.045, highlight: 134 },
    green: { ambient: .67, separation: .015, highlight: 174 },
    blue: { ambient: .79, separation: .10, highlight: 199 },
  },
}

const COLOR_CHANNELS = ['red', 'green', 'blue'] as const
const MAX_COLOR_CHANNEL = 255
const SOFT_SHADOW = { innerEdge: .52, innerOpacity: .65 }

const RELIEF_STOPS = [
  { at: 0, slope: .83 },
  { at: .23, slope: .45 },
  { at: .49, slope: .10 },
  { at: .72, slope: -.42 },
  { at: 1, slope: -.95 },
]

export interface ArtMaterial {
  readonly albedo: string
  readonly finish: keyof typeof FINISH
}

/** Analytic height gradients feed the world slope-light policy. The same
 * albedo can shade raised and recessed faces without a sprite normal map. */
export function zoneMaterialColor(
  { albedo, finish }: ArtMaterial,
  slope: Vector2,
  night: boolean,
): readonly number[] {
  const light = geometrySlopeLight(slope)
  const { diffuse, sheen } = FINISH[finish]
  const grade = night ? ART_GRADE.night : ART_GRADE.day
  const highlightSlope = Math.max(0, light)
  const glint = highlightSlope * highlightSlope * sheen
  return colorFromHex(albedo).map((channel, i) => {
    const { ambient, separation, highlight } = grade[COLOR_CHANNELS[i] ?? 'red']
    const lit = channel * ambient * (1 + light * (diffuse + separation))
    return Math.round(clamp(lit + (highlight - lit) * glint, 0, MAX_COLOR_CHANNEL))
  })
}

export function flatArtColor(albedo: string, night: boolean): string {
  return `rgb(${zoneMaterialColor({ albedo, finish: 'cloth' }, { x: 0, y: 0 }, night).join(' ')})`
}

export function reliefFill(
  ctx: CanvasRenderingContext2D,
  { x, y, rx, ry }: ArtEllipse,
  material: ArtMaterial,
  night: boolean,
  depth = 1,
): CanvasGradient {
  const sun = WORLD_LIGHTING.sunShadowDirection
  // In local canvas axes, the raised shoulder faces northwest and the opposite edge falls away.
  const dx = rx * sun.x
  const dy = ry * sun.y
  const paint = ctx.createLinearGradient(x - dx, y - dy, x + dx, y + dy)
  for (const { at, slope } of RELIEF_STOPS) {
    const sample = { x: sun.x * slope * depth, y: sun.y * slope * depth }
    paint.addColorStop(at, `rgb(${zoneMaterialColor(material, sample, night).join(' ')})`)
  }
  return paint
}

export function fillArtEllipse(
  ctx: CanvasRenderingContext2D,
  { x, y, rx, ry }: ArtEllipse,
  fill: string | CanvasGradient,
): void {
  ctx.fillStyle = fill
  ctx.beginPath()
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU)
  ctx.fill()
}

export function softArtShadow(ctx: CanvasRenderingContext2D, { x, y, rx, ry }: ArtEllipse, night: boolean, alpha: number): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(rx, ry)
  const paint = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
  const shade = night ? '3, 10, 20' : '18, 28, 22'
  paint.addColorStop(0, `rgba(${shade}, ${alpha})`)
  paint.addColorStop(SOFT_SHADOW.innerEdge, `rgba(${shade}, ${alpha * SOFT_SHADOW.innerOpacity})`)
  paint.addColorStop(1, `rgba(${shade}, 0)`)
  fillArtEllipse(ctx, { x: 0, y: 0, rx: 1, ry: 1 }, paint)
  ctx.restore()
}
