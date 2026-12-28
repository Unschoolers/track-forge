import { clamp } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/model'
import { colorFromHex } from './bitmapTerrainPalette'
import { GROUND_TILE_SIZE, type GroundTile } from './groundTexture'
import { WATER_SHALLOW_RADIUS, type BankSegment } from './terrainBitmapPrimitives'

const TIRE_CENTER_OFFSET = 4.45
const BLOCK_TONES = 2
const UNIT_DIAMETER = 2
const FULL_TURN = Math.PI * UNIT_DIAMETER

const COPING = {
  width: 9, feather: 0.9, spacing: 24, jointWidth: 1.65,
  footStart: 6.1, footSlope: 1.9, footShade: 0.84,
  steelWidth: 3.4, steelBevel: 1.7, wetWidth: 2.3, wetStrength: 0.64,
  stoneLight: 0.59, grain: 0.25, blockVariation: 0.11, jointShade: 0.77,
  day: { stone: '#9c856a', highlight: '#e9d9b5', shadow: '#534f46', steel: '#4c6469', wet: '#8dc1b6' },
  night: { stone: '#665c55', highlight: '#aa9e88', shadow: '#2a3038', steel: '#264051', wet: '#56979c' },
}
const HARDWARE = {
  spacing: 96, phase: 32, endTolerance: 0.00001, lightInterval: 2,
  bollard: {
    plate: { x: -0.4, y: -3.7, radiusX: 4.1, radiusY: 2.7 },
    post: { x: -0.7, y: -4.8, radiusX: 2.8, radiusY: 2.3 },
    collar: { x: -3.3, y: -4.7, width: 5.1, height: 1.25 },
    cap: { x: -0.7, y: -5.6, radiusX: 2.6, radiusY: 1.5 },
  },
  tires: {
    centers: [-TIRE_CENTER_OFFSET, TIRE_CENTER_OFFSET],
    anchor: { y: 0, radiusX: 0.9, radiusY: 2.6 },
    edge: { y: 2.7, radiusX: 3.65, radiusY: 2.8 },
    rubber: { y: 3.4, radiusX: 3.55, radiusY: 2.55 },
    opening: { y: 3.65, radiusX: 1.65, radiusY: 1.1 },
  },
  day: {
    plate: '#514742', post: '#303538', postCap: '#4c5553', collar: '#baa166',
    anchor: '#677477', tire: '#172127', tireEdge: '#677773', opening: '#234951',
  },
  night: {
    plate: '#28313a', post: '#141e2a', postCap: '#344554', collar: '#84734f',
    anchor: '#415d67', tire: '#0b1823', tireEdge: '#405966', opening: '#183947',
  },
}
const AMBER = {
  mount: { x: 6.1, y: -3, radiusX: 2.5, radiusY: 2.1 },
  lens: { x: 6.1, y: -3.3, radiusX: 1.5, radiusY: 1.35, on: '#fff0bf', off: '#b38856' },
  landPool: { x: 6.1, y: -3.3, radiusX: 7.8, radiusY: 5.5 },
  waterPool: { x: 6.1, y: 1.8, radiusX: 13.3, radiusY: 16.5 },
  landGlow: '#ffb255a6', waterGlow: '#f6b2636b', falloff: '#dda36135', edge: '#dda36100',
  reflection: '#ffcd82', peakOpacity: 0.88, depth: 31,
  ripples: [
    { x: 6, y: 4, width: 5.4, height: 2 },
    { x: 8, y: 7.7, width: 7.4, height: 1.7 },
    { x: 5, y: 11.3, width: 9.3, height: 1.7 },
    { x: 7, y: 16, width: 11, height: 2 },
    { x: 3, y: 21.2, width: 9.8, height: 1.5 },
    { x: 7, y: 26.2, width: 9.1, height: 1.3 },
  ],
}
const PIXEL = { blue: 2, alpha: 3, channels: 4, fullOpacity: 255 }
const GRADIENT_MIDPOINT = 0.5

type Color = ReturnType<typeof colorFromHex>
type Oval = Vector2 & { readonly radiusX: number; readonly radiusY: number }
type HardwareColors = (typeof HARDWARE)['day' | 'night']
type QuayContext = Pick<CanvasRenderingContext2D, 'save' | 'restore' | 'translate' | 'rotate' |
  'fillStyle' | 'fillRect' | 'globalAlpha' | 'createLinearGradient' | 'createRadialGradient' |
  'scale' | 'beginPath' | 'ellipse' | 'fill'>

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
  const steel = colorFromHex(finish.steel), waterline = colorFromHex(finish.wet)
  return (offset: number, distance: number, variation: number): void => {
    if (distance >= COPING.width) return
    const sample = along[offset / PIXEL.channels] ?? 0
    const block = Math.round(sample / COPING.spacing)
    const jointDistance = Math.abs(sample - block * COPING.spacing)
    const joint = COPING.jointShade * clamp(1 - jointDistance / COPING.jointWidth, 0, 1)
    const foot = COPING.footShade * clamp((distance - COPING.footStart) / COPING.footSlope, 0, 1)
    const lip = clamp((COPING.steelWidth - distance) / COPING.steelBevel, 0, 1)
    const damp = COPING.wetStrength * clamp(1 - distance / COPING.wetWidth, 0, 1)
    const brightness = COPING.stoneLight + variation * COPING.grain - Math.abs(block % BLOCK_TONES) * COPING.blockVariation
    writeCopingColor(data, offset, stone, highlight, brightness)
    blendCopingColor(data, offset, steel, lip)
    blendCopingColor(data, offset, waterline, damp)
    blendCopingColor(data, offset, shadow, Math.max(joint, foot))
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
  for (const fitting of fittings) {
    paintFitting(context, fitting, () => {
      paintBollard(context, colors)
      if (fitting.lamp) paintLamp(context, night)
    })
  }
}

function fillOval(context: QuayContext, { x, y, radiusX, radiusY }: Oval, color: string): void {
  context.fillStyle = color
  context.beginPath()
  context.ellipse(x, y, radiusX, radiusY, 0, 0, FULL_TURN)
  context.fill()
}

function paintBollard(context: QuayContext, colors: HardwareColors): void {
  const { plate, post, collar, cap } = HARDWARE.bollard
  fillOval(context, plate, colors.plate)
  fillOval(context, post, colors.post)
  context.fillStyle = colors.collar
  context.fillRect(collar.x, collar.y, collar.width, collar.height)
  fillOval(context, cap, colors.postCap)
}

function paintLamp(context: QuayContext, night: boolean): void {
  const { mount, lens, landPool, landGlow } = AMBER
  fillOval(context, mount, HARDWARE[night ? 'night' : 'day'].post)
  if (night) paintAmberPool(context, landPool, landGlow)
  fillOval(context, lens, night ? lens.on : lens.off)
}

function paintAmberPool(context: QuayContext, { x, y, radiusX, radiusY }: Oval, center: string): void {
  context.save()
  context.translate(x, y)
  context.scale(radiusX, radiusY)
  const glow = context.createRadialGradient(0, 0, 0, 0, 0, 1)
  glow.addColorStop(0, center)
  glow.addColorStop(GRADIENT_MIDPOINT, AMBER.falloff)
  glow.addColorStop(1, AMBER.edge)
  context.fillStyle = glow
  context.fillRect(-1, -1, UNIT_DIAMETER, UNIT_DIAMETER)
  context.restore()
}

function paintAmberRipples(context: QuayContext): void {
  context.save()
  for (const { x, y, width, height } of AMBER.ripples) {
    const left = x - width, right = x + width
    const light = context.createLinearGradient(left, y, right, y)
    light.addColorStop(0, AMBER.edge)
    light.addColorStop(GRADIENT_MIDPOINT, AMBER.reflection)
    light.addColorStop(1, AMBER.edge)
    context.fillStyle = light
    const falloff = 1 - y / AMBER.depth
    context.globalAlpha = AMBER.peakOpacity * falloff * falloff
    context.fillRect(left, y, right - left, height)
  }
  context.restore()
}

function paintTires(context: QuayContext, colors: HardwareColors): void {
  const { centers, anchor, edge, rubber, opening } = HARDWARE.tires
  for (const x of centers) {
    fillOval(context, { x, ...anchor }, colors.anchor)
    fillOval(context, { x, ...edge }, colors.tireEdge)
    fillOval(context, { x, ...rubber }, colors.tire)
    fillOval(context, { x, ...opening }, colors.opening)
  }
}

/** Paint inside the caller's water mask so islands and thin channels stay dry. */
export function paintHarborFenders(context: QuayContext, fittings: readonly QuayFitting[], weather: { night: boolean; snow: boolean }): void {
  const colors = HARDWARE[weather.night ? 'night' : 'day']
  for (const fitting of fittings) {
    paintFitting(context, fitting, () => {
      if (fitting.lamp && weather.night && !weather.snow) {
        paintAmberPool(context, AMBER.waterPool, AMBER.waterGlow)
        paintAmberRipples(context)
      }
      paintTires(context, colors)
    })
  }
}
