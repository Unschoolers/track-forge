import { isMagentaPaint } from '@/presentation/paintKey'
import type { CarId } from '@/domain/carId'
import type { StudioArtwork } from '@/domain/contentStudio/catalog'
import { isPaintColor, PAINT_COLORS, PAINT_IDS, type PaintColor } from '@/domain/progression/carPaint'
import { createPaintedVehicleBitmap, createVehiclePaintContext } from '@/presentation/vehiclePaintArt'
import { element } from '@/ui/dom'

export async function decodePaintImage(url: string) {
  const image = new Image()
  image.src = url
  await image.decode()
  return image
}

/** Reserve saturated magenta and its shaded highlights, excluding blue glass and warm decals. */
export function extractMagenta(data: Uint8ClampedArray) {
  let painted = 0
  let visible = 0
  for (let i = 0; i < data.length; i += 4) {
    const red = data[i] ?? 0, green = data[i + 1] ?? 0, blue = data[i + 2] ?? 0
    const alpha = data[i + 3] ?? 0
    const keyed = isMagentaPaint(red, green, blue)
    visible += alpha
    if (keyed) painted += alpha
    data[i] = data[i + 1] = data[i + 2] = 255
    data[i + 3] = keyed ? alpha : 0
  }
  return visible ? painted / visible : 0
}

export async function keyVehicle(upload: StudioArtwork): Promise<StudioArtwork> {
  if (upload.type !== 'upload') return upload
  const { width, height } = upload
  const image = await decodePaintImage(upload.dataUrl)
  const ctx = createVehiclePaintContext(width, height)
  ctx.drawImage(image, 0, 0)
  const mask = ctx.getImageData(0, 0, width, height)
  if (extractMagenta(mask.data) < .02) return upload
  ctx.putImageData(mask, 0, 0)
  return { ...upload, paintMask: ctx.canvas.toDataURL('image/png') }
}

export function paintSelector(factory: PaintColor | 'factory', change: (paint: PaintColor | 'mask' | 'source' | 'factory') => void) {
  const label = element('label', '', 'Preview paint')
  const select = element('select')
  select.setAttribute('aria-label', 'Preview paint')
  if (factory === 'factory') select.add(new Option('Factory', 'factory'))
  for (const id of PAINT_IDS) select.add(new Option(PAINT_COLORS[id].label, id))
  select.add(new Option('Paint mask', 'mask'))
  select.add(new Option('Original artwork', 'source'))
  select.value = factory
  select.addEventListener('change', () => {
    const value = select.value
    if (isPaintColor(value) || value === 'factory' || value === 'mask' || value === 'source') change(value)
  })
  label.append(select)
  return label
}

export async function paintedImage(source: HTMLImageElement, car: CarId, mask: HTMLImageElement, paint: PaintColor | 'mask' | 'source') {
  if (paint === 'source') return source
  if (paint === 'mask') return mask
  const canvas = createPaintedVehicleBitmap(source, { car, paint, finish: 'matte' }, { paintMask: mask })
  return decodePaintImage(canvas.toDataURL('image/png'))
}
