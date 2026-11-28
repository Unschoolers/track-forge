import type { CarId } from '@/domain/model'
import { PAINT_COLORS, type PaintColor } from '@/domain/progression/carPaint'

const FACTORY_HUE: Record<CarId, number> = { blue: 210, red: 0, green: 110, yellow: 50 }

/** Preserve alpha, highlights and value; only recolor pixels near the factory body hue. */
export function recolorBodyPixels(data: Uint8ClampedArray, car: CarId, paint: PaintColor): void {
  const target = PAINT_COLORS[paint].hue
  const source = FACTORY_HUE[car]
  for (let i = 0; i + 3 < data.length; i += 4) {
    if (!data[i + 3]) continue
    const r = data[i] ?? 0, g = data[i + 1] ?? 0, b = data[i + 2] ?? 0
    const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min
    if (max < 35 || delta < 20 || delta / max < 0.25) continue
    const hue = ((max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4) * 60 + 360) % 360
    const offset = ((hue - source + 540) % 360) - 180
    if (Math.abs(offset) > 38) continue
    if (paint === 'black' || paint === 'white' || paint === 'silver') {
      const luminance = .2126 * r + .7152 * g + .0722 * b
      const shade = paint === 'black' ? 12 + luminance * .24 : paint === 'white' ? 135 + luminance * .47 : 55 + luminance * .72
      data[i] = shade
      data[i + 1] = shade
      data[i + 2] = shade
      continue
    }
    const newHue = ((target + offset + 360) % 360) / 60
    const x = delta * (1 - Math.abs(newHue % 2 - 1))
    const rgb = newHue < 1 ? [delta, x, 0] : newHue < 2 ? [x, delta, 0] :
      newHue < 3 ? [0, delta, x] : newHue < 4 ? [0, x, delta] :
        newHue < 5 ? [x, 0, delta] : [delta, 0, x]
    const metallic = paint === 'gold' ? .82 : 1
    data[i] = (rgb[0] ?? 0) * metallic + min
    data[i + 1] = (rgb[1] ?? 0) * metallic + min
    data[i + 2] = (rgb[2] ?? 0) * metallic + min
  }
}

/** Called only on preview creation or scene boot, never by a race render tick. */
export function createPaintedVehicleBitmap(image: HTMLImageElement, car: CarId, paint: PaintColor): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Vehicle paint canvas is unavailable')
  context.drawImage(image, 0, 0)
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
  recolorBodyPixels(pixels.data, car, paint)
  context.putImageData(pixels, 0, 0)
  return canvas
}
