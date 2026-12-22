import type { VehicleSkinId } from '@/domain/progression/vehicleSkinId'
import type { CarId } from '@/domain/model'
import { PAINT_COLORS, paintRarity, type PaintChoice, type PaintColor } from '@/domain/progression/carPaint'
import type { ShopAppearance } from '@/domain/progression/shopAppearance'
import { drawMetallicReflection, finishStyle, METALLIC_STUDIO_ANGLE, type FinishStyle } from './metallicVehicleFinish'

const FACTORY_HUE: Record<CarId, number> = { blue: 210, red: 0, green: 110, yellow: 50 }

const NEUTRAL_PAINT: Partial<Record<PaintColor, readonly [number, number]>> = {
  black: [12, .24], white: [135, .47], silver: [55, .72],
}

function hueChannels(hue: number, delta: number): readonly [number, number, number] {
  const x = delta * (1 - Math.abs(hue % 2 - 1))
  if (hue < 1) return [delta, x, 0]
  if (hue < 2) return [x, delta, 0]
  if (hue < 3) return [0, delta, x]
  if (hue < 4) return [0, x, delta]
  if (hue < 5) return [x, 0, delta]
  return [delta, 0, x]
}

function bodyHue(r: number, g: number, b: number, max: number, delta: number): number {
  if (max === r) return ((g - b) / delta * 60 + 360) % 360
  if (max === g) return (((b - r) / delta + 2) * 60 + 360) % 360
  return (((r - g) / delta + 4) * 60 + 360) % 360
}

// Magenta has little green. Use brightness and retain desaturated highlights.
function keyedNeutral([base, gain]: readonly [number, number], min: number, max: number) {
  const tone = base + max * gain
  return tone + (max - tone) * min / Math.max(1, max)
}

function paintPanelOffset(data: Uint8ClampedArray, index: number, source: number, keyed?: Uint8ClampedArray): number | undefined {
  if (keyed) return keyed[index + 3] ? 0 : undefined
  const r = data[index] ?? 0, g = data[index + 1] ?? 0, b = data[index + 2] ?? 0
  const max = Math.max(r, g, b), delta = max - Math.min(r, g, b)
  if (max < 35 || delta < 20 || delta / max < 0.25) return undefined
  const offset = ((bodyHue(r, g, b, max, delta) - source + 540) % 360) - 180
  return Math.abs(offset) <= 38 ? offset : undefined
}

interface PaintTarget {
  readonly hue: number
  readonly neutral: readonly [number, number] | undefined
  readonly saturation: number
}

function recolorPixel(data: Uint8ClampedArray, index: number, offset: number, keyed: boolean, { hue, neutral, saturation }: PaintTarget): void {
  const r = data[index] ?? 0, g = data[index + 1] ?? 0, b = data[index + 2] ?? 0
  const max = Math.max(r, g, b), min = Math.min(r, g, b)
  if (neutral) {
    const shade = keyed ? keyedNeutral(neutral, min, max)
      : neutral[0] + (.2126 * r + .7152 * g + .0722 * b) * neutral[1]
    data[index] = shade
    data[index + 1] = shade
    data[index + 2] = shade
    return
  }
  const newHue = ((hue + offset + 360) % 360) / 60
  const [red, green, blue] = hueChannels(newHue, max - min)
  data[index] = red * saturation + min
  data[index + 1] = green * saturation + min
  data[index + 2] = blue * saturation + min
}

// A stock window can have the same hue as the body but much less chroma.
// Fade the reflection before changing hue so even neutral paint keeps the same cutout.
function stockReflectionWeight(data: Uint8ClampedArray, index: number): number {
  const r = data[index] ?? 0, g = data[index + 1] ?? 0, b = data[index + 2] ?? 0
  const chroma = Math.max(r, g, b) - Math.min(r, g, b)
  const amount = Math.min(1, Math.max(0, (chroma - 48) / 112))
  return amount * amount * (3 - 2 * amount)
}

/** Preserve alpha, highlights and value; use the authored mask or the stock body hue.
 * A supplied mask records the same body pixels before their hue changes. */
export function recolorBodyPixels(data: Uint8ClampedArray, car: CarId, paint: PaintChoice, mask?: Uint8ClampedArray, keyed?: Uint8ClampedArray): void {
  const source = FACTORY_HUE[car]
  const target = paint === 'factory' ? undefined : {
    hue: PAINT_COLORS[paint].hue, neutral: NEUTRAL_PAINT[paint], saturation: paint === 'gold' ? .82 : 1,
  }
  for (let index = 0; index + 3 < data.length; index += 4) {
    const alpha = data[index + 3] ?? 0
    if (!alpha) continue
    const offset = paintPanelOffset(data, index, source, keyed)
    if (offset === undefined) continue
    if (mask) mask[index + 3] = alpha * (keyed ? (keyed[index + 3] ?? 0) / 255 : stockReflectionWeight(data, index))
    if (target) recolorPixel(data, index, offset, keyed !== undefined, target)
  }
}

export function createVehiclePaintContext(width: number, height: number): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Vehicle paint canvas is unavailable')
  return context
}

function readMask(image: HTMLImageElement, width: number, height: number) {
  const context = createVehiclePaintContext(width, height)
  context.drawImage(image, 0, 0)
  return context.getImageData(0, 0, width, height).data
}

const paintSources = new WeakMap<HTMLImageElement, { source: HTMLImageElement; mask: HTMLImageElement | undefined }>()

/** Stock colors use hue selection. Uploaded bodywork needs its authored mask. */
export function canApplyVehicleFinish(image: HTMLImageElement): boolean {
  const source = paintSources.get(image)
  return !source || Boolean(source.mask)
}

export function vehiclePaintSource(image: HTMLImageElement) { return paintSources.get(image) }

/** Repaint from the untouched authoring asset to avoid accumulating shifts and losing neutral shades. */
export function registerPaintSource(factory: HTMLImageElement, source: HTMLImageElement, mask: HTMLImageElement | undefined): void {
  paintSources.set(factory, { source, mask })
}

interface VehiclePaintOptions {
  paintMask?: HTMLImageElement
  skin?: VehicleSkinId | undefined
  night?: boolean
  finish?: ShopAppearance['finish'] | undefined
  onMetallicMask?: ((mask: HTMLCanvasElement) => void) | undefined
}

function applyFinish(context: CanvasRenderingContext2D, mask: ImageData, night: boolean, style: FinishStyle, onMask: VehiclePaintOptions['onMetallicMask']): void {
  const body = createVehiclePaintContext(mask.width, mask.height)
  body.putImageData(mask, 0, 0)
  if (onMask) {
    onMask(body.canvas)
    return
  }
  const reflection = createVehiclePaintContext(mask.width, mask.height)
  drawMetallicReflection(reflection, body.canvas, METALLIC_STUDIO_ANGLE, night, style)
  // Preserve the factory bitmap's alpha around its antialiased silhouette.
  context.globalCompositeOperation = 'source-atop'
  context.drawImage(reflection.canvas, 0, 0)
}

function legacyFinish(car: CarId, paint: PaintChoice): 'matte' | 'metallic' {
  return paint !== 'factory' && paintRarity(car, paint) === 'Super rare' ? 'metallic' : 'matte'
}

/** Paint canvases and reflection masks are prepared outside the race render tick. */
export function createPaintedVehicleBitmap(
  image: HTMLImageElement, car: CarId, paint: PaintChoice,
  { night = false, finish, onMetallicMask, paintMask }: VehiclePaintOptions = {},
): HTMLCanvasElement {
  const original = paintSources.get(image)
  const width = image.naturalWidth
  const height = image.naturalHeight
  const context = createVehiclePaintContext(width, height)
  context.drawImage(paint === 'factory' ? image : original?.source ?? image, 0, 0)
  // Unmasked uploads are fixed artwork, identical to the Studio preview.
  if (!canApplyVehicleFinish(image)) return context.canvas
  const material = finishStyle(finish ?? legacyFinish(car, paint))
  if (paint === 'factory' && !material) return context.canvas
  const pixels = context.getImageData(0, 0, width, height)
  const mask = material ? context.createImageData(width, height) : undefined
  const key = paintMask ?? original?.mask
  const keyed = key && readMask(key, width, height)
  recolorBodyPixels(pixels.data, car, paint, mask?.data, keyed)
  if (paint !== 'factory') context.putImageData(pixels, 0, 0)
  if (mask && material) applyFinish(context, mask, night, material, onMetallicMask)
  return context.canvas
}

/** The Garage uses the same body and masked finish as the test drive. */
export function createShopVehicleBitmap(image: HTMLImageElement, { car, paint, skin, finish }: ShopAppearance): HTMLCanvasElement {
  return createPaintedVehicleBitmap(image, car, paint, { skin, finish })
}
