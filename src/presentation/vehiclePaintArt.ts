import { MONSTER_TRUCK_SKIN_ID, VINTAGE_SKIN_ID, type VehicleSkinId } from '@/domain/progression/vehicleSkinId'
import { recolorVintagePanels } from './vintageBodyPaint'
import type { CarId } from '@/domain/model'
import { PAINT_COLORS, paintRarity, type PaintColor } from '@/domain/progression/carPaint'
import { drawMetallicReflection, METALLIC_STUDIO_ANGLE } from './metallicVehicleFinish'

const FACTORY_HUE: Record<CarId, number> = { blue: 210, red: 0, green: 110, yellow: 50 }

const MONSTER_TRUCK_HUE = 75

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

/** Preserve alpha, highlights and value; only recolor pixels near the factory body hue.
 * A supplied mask records the same body pixels before their hue changes. */
export function recolorBodyPixels(data: Uint8ClampedArray, car: CarId, paint: PaintColor, mask?: Uint8ClampedArray, input: number | Uint8ClampedArray = FACTORY_HUE[car]): void {
  const keyed = typeof input === 'number' ? undefined : input
  const source = typeof input === 'number' ? input : 0
  const target = PAINT_COLORS[paint].hue
  const neutral = NEUTRAL_PAINT[paint]
  const saturation = paint === 'gold' ? .82 : 1
  for (let i = 0; i + 3 < data.length; i += 4) {
    const alpha = data[i + 3] ?? 0
    if (!alpha) continue
    const r = data[i] ?? 0, g = data[i + 1] ?? 0, b = data[i + 2] ?? 0
    const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min
    if (keyed ? !keyed[i + 3] : max < 35 || delta < 20 || delta / max < 0.25) continue
    const hue = bodyHue(r, g, b, max, delta)
    const offset = keyed ? 0 : ((hue - source + 540) % 360) - 180
    if (Math.abs(offset) > 38) continue
    if (mask) mask[i + 3] = alpha
    if (neutral) {
      const luminance = .2126 * r + .7152 * g + .0722 * b
      const shade = neutral[0] + luminance * neutral[1]
      data[i] = shade
      data[i + 1] = shade
      data[i + 2] = shade
      continue
    }
    const newHue = ((target + offset + 360) % 360) / 60
    const [red, green, blue] = hueChannels(newHue, delta)
    data[i] = red * saturation + min
    data[i + 1] = green * saturation + min
    data[i + 2] = blue * saturation + min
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

/** Repaint from the untouched authoring asset to avoid accumulating shifts and losing neutral shades. */
export function registerPaintSource(factory: HTMLImageElement, source: HTMLImageElement, mask: HTMLImageElement | undefined): void {
  paintSources.set(factory, { source, mask })
}

/** Paint canvases and reflection masks are prepared outside the race render tick. */
export function createPaintedVehicleBitmap(
  image: HTMLImageElement, car: CarId, paint: PaintColor,
  { skin, night = false, onMetallicMask, paintMask }: {
    paintMask?: HTMLImageElement
    skin?: VehicleSkinId | undefined
    night?: boolean
    onMetallicMask?: ((mask: HTMLCanvasElement) => void) | undefined
  } = {},
): HTMLCanvasElement {
  const original = paintSources.get(image)
  const width = image.naturalWidth
  const height = image.naturalHeight
  const context = createVehiclePaintContext(width, height)
  context.drawImage(original?.source ?? image, 0, 0)
  // Unmasked uploads are fixed artwork, identical to the Studio preview.
  if (original && !original.mask) return context.canvas
  const pixels = context.getImageData(0, 0, width, height)
  const metallic = paintRarity(car, paint) === 'Super rare'
  let mask: ImageData | undefined
  if (skin === VINTAGE_SKIN_ID) {
    mask = recolorVintagePanels(context, pixels, paint)
  } else {
    if (metallic) mask = context.createImageData(width, height)
    const source = skin === MONSTER_TRUCK_SKIN_ID ? MONSTER_TRUCK_HUE : FACTORY_HUE[car]
    const key = paintMask ?? original?.mask
    const keyed = key && readMask(key, width, height)
    recolorBodyPixels(pixels.data, car, paint, mask?.data, keyed ?? source)
  }
  context.putImageData(pixels, 0, 0)
  if (metallic && mask) {
    const body = createVehiclePaintContext(width, height)
    body.putImageData(mask, 0, 0)
    if (onMetallicMask) onMetallicMask(body.canvas)
    else {
      const reflection = createVehiclePaintContext(width, height)
      drawMetallicReflection(reflection, body.canvas, METALLIC_STUDIO_ANGLE, night)
      // Preserve the factory bitmap's alpha around its antialiased silhouette.
      context.globalCompositeOperation = 'source-atop'
      context.drawImage(reflection.canvas, 0, 0)
    }
  }
  return context.canvas
}
