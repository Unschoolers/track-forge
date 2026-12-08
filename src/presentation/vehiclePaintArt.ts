import type { CarId } from '@/domain/model'
import { PAINT_COLORS, paintRarity, type PaintColor } from '@/domain/progression/carPaint'
import { drawMetallicReflection, METALLIC_STUDIO_ANGLE } from './metallicVehicleFinish'

const FACTORY_HUE: Record<CarId, number> = { blue: 210, red: 0, green: 110, yellow: 50 }

/** HSV hue conversion for non-achromatic pixels. Channel ties follow RGB order. */
function rgbHue(r: number, g: number, b: number, max: number, delta: number): number {
  const sector = max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4
  return (sector * 60 + 360) % 360
}

/** Convert the destination hue sector to RGB while retaining the source chroma. */
function hueChannels(hue: number, chroma: number): readonly [number, number, number] {
  const x = chroma * (1 - Math.abs(hue % 2 - 1))
  if (hue < 1) return [chroma, x, 0]
  if (hue < 2) return [x, chroma, 0]
  if (hue < 3) return [0, chroma, x]
  if (hue < 4) return [0, x, chroma]
  if (hue < 5) return [x, 0, chroma]
  return [chroma, 0, x]
}

function neutralShade(paint: PaintColor, luminance: number): number | undefined {
  switch (paint) {
    case 'black': return 12 + luminance * .24
    case 'white': return 135 + luminance * .47
    case 'silver': return 55 + luminance * .72
    default: return undefined
  }
}

/** Preserve alpha, highlights and value; only recolor pixels near the factory body hue.
 * A supplied mask records the same body pixels before their hue changes. */
export function recolorBodyPixels(data: Uint8ClampedArray, car: CarId, paint: PaintColor, mask?: Uint8ClampedArray): void {
  const target = PAINT_COLORS[paint].hue
  const source = FACTORY_HUE[car]
  for (let i = 0; i + 3 < data.length; i += 4) {
    const alpha = data[i + 3] ?? 0
    if (!alpha) continue
    const r = data[i] ?? 0, g = data[i + 1] ?? 0, b = data[i + 2] ?? 0
    const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min
    if (max < 35 || delta < 20 || delta / max < 0.25) continue
    const hue = rgbHue(r, g, b, max, delta)
    const offset = ((hue - source + 540) % 360) - 180
    if (Math.abs(offset) > 38) continue
    if (mask) mask[i + 3] = alpha
    const shade = neutralShade(paint, .2126 * r + .7152 * g + .0722 * b)
    if (shade !== undefined) {
      data[i] = shade
      data[i + 1] = shade
      data[i + 2] = shade
      continue
    }
    const newHue = ((target + offset + 360) % 360) / 60
    const [red, green, blue] = hueChannels(newHue, delta)
    const saturation = paint === 'gold' ? .82 : 1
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

/** Paint canvases and reflection masks are prepared outside the race render tick. */
export function createPaintedVehicleBitmap(
  image: HTMLImageElement, car: CarId, paint: PaintColor, night = false,
  onMetallicMask?: (mask: HTMLCanvasElement) => void,
): HTMLCanvasElement {
  const width = image.naturalWidth
  const height = image.naturalHeight
  const context = createVehiclePaintContext(width, height)
  context.drawImage(image, 0, 0)
  const pixels = context.getImageData(0, 0, width, height)
  const metallic = paintRarity(car, paint) === 'Super rare'
  const mask = metallic ? context.createImageData(width, height) : undefined
  recolorBodyPixels(pixels.data, car, paint, mask?.data)
  context.putImageData(pixels, 0, 0)
  if (mask) {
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
