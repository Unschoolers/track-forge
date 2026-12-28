import { clamp } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/model'
import { colorFromHex } from './bitmapTerrainPalette'
import { GROUND_TILE_SIZE, type GroundTile } from './groundTexture'
import { WATER_SHALLOW_RADIUS, type BankSegment } from './terrainBitmapPrimitives'

const COPING = {
  width: 9, feather: 2, spacing: 24, jointWidth: 1.6, outerBevel: 6,
  steelWidth: 2.8, steelBevel: 1.5, stoneLight: 0.62, grain: 0.24, jointShade: 0.66,
  day: { stone: '#a79f8c', highlight: '#e7ddc1', shadow: '#52504a', steel: '#536872', metalLight: '#b5c5c9' },
  night: { stone: '#515962', highlight: '#9b9f9a', shadow: '#23303c', steel: '#263c4d', metalLight: '#72939f' },
}
const HARDWARE = {
  spacing: 96, phase: 32, endTolerance: 0.00001, lightInterval: 2,
  cleat: { x: -4, y: -7, width: 8, height: 4, insetX: -3, insetY: -6, insetWidth: 6 },
  fender: { x: -6, y: -1, width: 12, height: 5, insetX: -4, insetY: 1, insetWidth: 8 },
  day: { cleat: '#263233', cleatEdge: '#9aaba9', fender: '#1b282e', fenderEdge: '#5b6665' },
  night: { cleat: '#14222d', cleatEdge: '#718390', fender: '#111e2a', fenderEdge: '#3b5260' },
}
const AMBER = {
  lens: { x: 4, y: -4, width: 3, height: 2, on: '#e8ab64', off: '#946340' },
  color: '#f2b66d', edge: '#f2b66d00', peakOpacity: 0.43, depth: 30,
  ripples: [
    { x: 4, y: 5, width: 5, height: 1.3 },
    { x: 5, y: 8, width: 7, height: 1.6 },
    { x: 3, y: 12, width: 8, height: 1.5 },
    { x: 6, y: 17, width: 9, height: 1.7 },
    { x: 2, y: 23, width: 11, height: 1.3 },
  ],
}
const PIXEL = { blue: 2, alpha: 3, channels: 4, fullOpacity: 255 }
const GRADIENT_MIDPOINT = 0.5

type Color = ReturnType<typeof colorFromHex>
type QuayContext = Pick<CanvasRenderingContext2D, 'save' | 'restore' | 'translate' | 'rotate' |
  'fillStyle' | 'fillRect' | 'globalAlpha' | 'createLinearGradient'>

function mixChannel(from: number, to: number, weight: number): number {
  return from + (to - from) * weight
}

function writeCopingColor(data: Uint8ClampedArray, offset: number, from: Color, to: Color, shade: number): void {
  data[offset] = mixChannel(from[0], to[0], shade)
  data[offset + 1] = mixChannel(from[1], to[1], shade)
  data[offset + PIXEL.blue] = mixChannel(from[2], to[2], shade)
}

/** At the waterline a narrow steel nosing sits in front of the warmer limestone. */
export function harborCopingWriter(data: Uint8ClampedArray, night: boolean, along: Float32Array, frost?: Color) {
  const finish = COPING[night ? 'night' : 'day']
  const stone = colorFromHex(finish.stone), shadow = colorFromHex(finish.shadow)
  const highlight = frost ?? colorFromHex(finish.highlight)
  const steel = colorFromHex(finish.steel), metalLight = colorFromHex(finish.metalLight)
  return (offset: number, distance: number, variation: number): void => {
    if (distance >= COPING.width) return
    const sample = along[offset / PIXEL.channels] ?? 0
    const jointDistance = Math.abs(sample - Math.round(sample / COPING.spacing) * COPING.spacing)
    const joint = COPING.jointShade * clamp(1 - jointDistance / COPING.jointWidth, 0, 1)
    const bevel = clamp((distance - COPING.outerBevel) / (COPING.width - COPING.outerBevel), 0, 1)
    const lip = clamp((COPING.steelWidth - distance) / COPING.steelBevel, 0, 1)
    writeCopingColor(data, offset, stone, highlight, COPING.stoneLight + variation * COPING.grain)
    blendCopingColor(data, offset, steel, lip)
    blendCopingColor(data, offset, metalLight, lip * (1 - lip))
    blendCopingColor(data, offset, shadow, Math.max(joint, bevel))
    data[offset + PIXEL.alpha] = PIXEL.fullOpacity * clamp((COPING.width - distance) / COPING.feather, 0, 1)
  }
}

function blendCopingColor(data: Uint8ClampedArray, offset: number, color: Color, weight: number): void {
  data[offset] = mixChannel(data[offset] ?? 0, color[0], weight)
  data[offset + 1] = mixChannel(data[offset + 1] ?? 0, color[1], weight)
  data[offset + PIXEL.blue] = mixChannel(data[offset + PIXEL.blue] ?? 0, color[2], weight)
}

export interface QuayFitting extends Vector2 {
  readonly angle: number
  readonly lamp: boolean
}

function fitsTile(point: Vector2, tile: Pick<GroundTile, 'x' | 'y'>): boolean {
  const left = tile.x * GROUND_TILE_SIZE, top = tile.y * GROUND_TILE_SIZE
  return point.x >= left - WATER_SHALLOW_RADIUS && point.x <= left + GROUND_TILE_SIZE + WATER_SHALLOW_RADIUS &&
    point.y >= top - WATER_SHALLOW_RADIUS && point.y <= top + GROUND_TILE_SIZE + WATER_SHALLOW_RADIUS
}

function fittingsOnBank({ start, end }: BankSegment, tile: Pick<GroundTile, 'x' | 'y'>): QuayFitting[] {
  const dx = end.x - start.x, dy = end.y - start.y
  const length = Math.hypot(dx, dy)
  if (length === 0) return []
  const tx = dx / length, ty = dy / length
  const phase = start.x * tx + start.y * ty
  const first = Math.ceil((phase - HARDWARE.phase - HARDWARE.endTolerance) / HARDWARE.spacing)
  const endPhase = phase + length - HARDWARE.endTolerance
  const fittings: QuayFitting[] = []
  for (let index = first; ; index++) {
    const step = index * HARDWARE.spacing + HARDWARE.phase
    if (step >= endPhase) break
    const distance = step - phase
    const point = { x: start.x + tx * distance, y: start.y + ty * distance }
    if (fitsTile(point, tile)) fittings.push({ ...point, angle: Math.atan2(dy, dx), lamp: index % HARDWARE.lightInterval === 0 })
  }
  return fittings
}

/** Half-open intervals keep a fitting on only one indexed bank segment. */
export function harborQuayFittings(banks: readonly BankSegment[], tile: Pick<GroundTile, 'x' | 'y'>): readonly QuayFitting[] {
  return banks.flatMap(bank => fittingsOnBank(bank, tile))
}

function paintFitting(context: QuayContext, fitting: QuayFitting, paint: () => void): void {
  context.save()
  context.translate(fitting.x, fitting.y)
  // The terrain compiler traces water on the right, at positive local y.
  context.rotate(fitting.angle)
  paint()
  context.restore()
}

export function paintHarborCleats(context: QuayContext, fittings: readonly QuayFitting[], night: boolean): void {
  const colors = HARDWARE[night ? 'night' : 'day']
  const { cleat } = HARDWARE
  const { lens } = AMBER
  for (const fitting of fittings) {
    paintFitting(context, fitting, () => {
      context.fillStyle = colors.cleat
      context.fillRect(cleat.x, cleat.y, cleat.width, cleat.height)
      context.fillStyle = colors.cleatEdge
      context.fillRect(cleat.insetX, cleat.insetY, cleat.insetWidth, 1)
      if (!fitting.lamp) return
      context.fillStyle = night ? lens.on : lens.off
      context.fillRect(lens.x, lens.y, lens.width, lens.height)
    })
  }
}

function paintAmberRipples(context: QuayContext): void {
  for (const { x, y, width, height } of AMBER.ripples) {
    const left = x - width, right = x + width
    const light = context.createLinearGradient(left, y, right, y)
    light.addColorStop(0, AMBER.edge)
    light.addColorStop(GRADIENT_MIDPOINT, AMBER.color)
    light.addColorStop(1, AMBER.edge)
    context.fillStyle = light
    const falloff = 1 - y / AMBER.depth
    context.globalAlpha = AMBER.peakOpacity * falloff * falloff
    context.fillRect(left, y, right - left, height)
  }
}

/** Paint inside the caller's water mask so islands and thin channels stay dry. */
export function paintHarborFenders(context: QuayContext, fittings: readonly QuayFitting[], weather: { night: boolean; snow: boolean }): void {
  const colors = HARDWARE[weather.night ? 'night' : 'day']
  const { fender } = HARDWARE
  for (const fitting of fittings) {
    paintFitting(context, fitting, () => {
      context.fillStyle = colors.fender
      context.fillRect(fender.x, fender.y, fender.width, fender.height)
      context.fillStyle = colors.fenderEdge
      context.fillRect(fender.insetX, fender.insetY, fender.insetWidth, 1)
      if (fitting.lamp && weather.night && !weather.snow) paintAmberRipples(context)
    })
  }
}
