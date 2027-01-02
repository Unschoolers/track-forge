import type { CarId } from '@/domain/carId'
import { PAINT_COLUMNS, PAINT_ROWS, PAINT_RGB, type PaintGrid } from '@/domain/party/paint'
import { getVehicleBitmap } from './vehicleBitmapArt'
import { createVehiclePaintContext, vehiclePaintSource } from './vehiclePaintArt'

export type PaintCoverage = 'body-mask' | 'hide-camouflage'

const CELL_WIDTH = 4
const WIDTH = PAINT_COLUMNS * CELL_WIDTH
const RGBA = { stride: 4, green: 1, blue: 2, alpha: 3 }
const FACTORY = -1
const CHANNELS = [PAINT_RGB.redShift, PAINT_RGB.greenShift, 0] as const

function read(context: CanvasRenderingContext2D, image: HTMLImageElement) {
  const { width, height } = context.canvas
  context.clearRect(0, 0, width, height)
  context.drawImage(image, 0, 0, width, height)
  return context.getImageData(0, 0, width, height)
}

type Artwork = { key: Uint8ClampedArray; mask: Uint8ClampedArray; factory: Uint8ClampedArray }
const sources = new WeakMap<HTMLImageElement, Artwork>()

/** Share immutable masks between the enlarged editor and all cars of the same model. */
function artwork(context: CanvasRenderingContext2D, image: HTMLImageElement, base: ImageData) {
  const cached = sources.get(image)
  if (cached) return cached
  const art = vehiclePaintSource(image)
  if (!art?.mask) throw new Error('Missing stock body mask.')
  const key = read(context, art.source).data
  const mask = read(context, art.mask).data
  context.putImageData(base, 0, 0)
  const source = { key, mask, factory: base.data.slice() }
  sources.set(image, source)
  return source
}

/** Restore stock pixels on erase. Magenta bodywork contributes shade and neutral highlights. */
function paintBody(out: Uint8ClampedArray, i: number, color: number, { factory, mask, key }: Artwork) {
  const weight = (mask[i + RGBA.alpha] ?? 0) / PAINT_RGB.mask
  if (!weight || !factory[i + RGBA.alpha]) return
  const shine = key[i + RGBA.green] ?? 0
  const shade = (Math.max(key[i] ?? 0, key[i + RGBA.blue] ?? 0) - shine) / PAINT_RGB.mask
  for (let channel = 0; channel < CHANNELS.length; channel++) {
    const original = factory[i + channel] ?? 0
    const component = (color >>> (CHANNELS[channel] ?? 0)) & PAINT_RGB.mask
    out[i + channel] = color === FACTORY ? original : original + weight * (shine + shade * component - original)
  }
}

// Preserve the silhouette and a little relief without leaving bright glass or lenses exposed.
const MATTE = { shadow: .84, contrast: .42, greenWeight: 2, totalWeight: 4 }
function paintCamouflage(out: Uint8ClampedArray, i: number, color: number, { factory }: Artwork) {
  if (!factory[i + RGBA.alpha]) return
  const light = (factory[i] ?? 0) + MATTE.greenWeight * (factory[i + RGBA.green] ?? 0) + (factory[i + RGBA.blue] ?? 0)
  const shade = MATTE.shadow + MATTE.contrast * light / (MATTE.totalWeight * PAINT_RGB.mask)
  for (let channel = 0; channel < CHANNELS.length; channel++) {
    const component = (color >>> (CHANNELS[channel] ?? 0)) & PAINT_RGB.mask
    out[i + channel] = color === FACTORY ? factory[i + channel] ?? 0 : shade * component
  }
}

const COVERAGE = { 'body-mask': paintBody, 'hide-camouflage': paintCamouflage } satisfies Record<PaintCoverage, typeof paintBody>

/** Reuse the canvas and pixel buffer. Only cells whose effective RGB changed need recoloring. */
export class LivePaintSurface {
  private readonly context: CanvasRenderingContext2D
  private readonly image: ImageData
  private readonly source: Artwork
  private readonly colors = new Int32Array(PAINT_COLUMNS * PAINT_ROWS).fill(FACTORY)

  private readonly recolor: typeof paintBody

  constructor(car: CarId, coverage: PaintCoverage) {
    this.recolor = COVERAGE[coverage]
    const image = getVehicleBitmap(car)
    if (!image) throw new Error(`Missing stock paint artwork for ${car}`)
    const height = Math.round(WIDTH * image.naturalHeight / image.naturalWidth)
    this.context = createVehiclePaintContext(WIDTH, height)
    this.image = read(this.context, image)
    this.source = artwork(this.context, image, this.image)
  }

  get canvas() { return this.context.canvas }

  /** Texture-local pixels. All paint operations preserve the factory silhouette. */
  contains(x: number, y: number): boolean {
    const { width, height } = this.image
    if (!(x >= 0 && x < width && y >= 0 && y < height)) return false
    const index = Math.floor(y) * width + Math.floor(x)
    return Boolean(this.source.factory[index * RGBA.stride + RGBA.alpha])
  }

  update(grid: PaintGrid): boolean {
    let changed = false
    for (let cell = 0; cell < grid.cells.length; cell++) {
      const slot = grid.cells[cell]
      const color = slot ? grid.palette[slot] ?? FACTORY : FACTORY
      if (this.colors[cell] === color) continue
      this.colors[cell] = color
      this.repaintCell(cell, color)
      changed = true
    }
    if (changed) this.context.putImageData(this.image, 0, 0)
    return changed
  }

  private repaintCell(cell: number, color: number) {
    const x = cell % PAINT_COLUMNS * CELL_WIDTH
    const row = Math.floor(cell / PAINT_COLUMNS)
    const top = Math.floor(row * this.image.height / PAINT_ROWS)
    const bottom = Math.floor((row + 1) * this.image.height / PAINT_ROWS)
    for (let y = top; y < bottom; y++) {
      const start = (y * WIDTH + x) * RGBA.stride
      const end = start + CELL_WIDTH * RGBA.stride
      for (let i = start; i < end; i += RGBA.stride) this.recolor(this.image.data, i, color, this.source)
    }
  }
}
