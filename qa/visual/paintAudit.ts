import { PAINT_ASSETS, type PaintAsset } from './paintCatalog'
import { checkFixedCell, checkPaintCell } from './paintCheck'

const THUMBNAIL_SIZE = 320
const ROOT = '/src/assets/environments/'

async function decode(url: string) {
  const image = new Image()
  image.src = url
  await image.decode()
  return image
}

function surface(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('A 2D canvas is required for pixel checks')
  return context
}

function thumbnail(image: HTMLImageElement) {
  const scale = Math.min(1, THUMBNAIL_SIZE / Math.max(image.width, image.height))
  const ctx = surface(Math.round(image.width * scale), Math.round(image.height * scale))
  ctx.drawImage(image, 0, 0, ctx.canvas.width, ctx.canvas.height)
  const encoded = ctx.canvas.toDataURL()
  ctx.canvas.width = 0
  return encoded
}

function pixels(ctx: CanvasRenderingContext2D, image: HTMLImageElement, x: number, y: number) {
  const { width, height } = ctx.canvas
  ctx.clearRect(0, 0, width, height)
  ctx.drawImage(image, x, y, width, height, 0, 0, width, height)
  return ctx.getImageData(0, 0, width, height).data
}

function png(ctx: CanvasRenderingContext2D, data: Uint8ClampedArray) {
  const image = ctx.createImageData(ctx.canvas.width, ctx.canvas.height)
  image.data.set(data)
  ctx.putImageData(image, 0, 0)
  return ctx.canvas.toDataURL()
}

function inspectCell(asset: PaintAsset, variant: number, source: Uint8ClampedArray, baked: Uint8ClampedArray,
  ctx: CanvasRenderingContext2D | undefined) {
  const { issues, mask, coverage, bakedCoverage, overlap, finishes } = checkPaintCell(source, baked, asset.policy, variant)
  const artwork = ctx ? {
    source: png(ctx, source), baked: png(ctx, baked), mask: png(ctx, mask),
    colors: finishes.map(finish => png(ctx, finish.pixels)),
  } : undefined
  return { variant, coverage, bakedCoverage, overlap, issues, finishes: finishes.map(finish => finish.name), artwork }
}

function layout(asset: PaintAsset, source: HTMLImageElement, baked: HTMLImageElement) {
  const { grid, path } = asset
  const width = grid?.cell ?? source.width
  const height = grid?.cell ?? source.height
  const columns = grid?.columns ?? 1
  const rows = grid?.rows ?? 1
  for (const image of [source, baked]) {
    if (image.width !== width * columns || image.height !== height * rows) throw new Error(`Invalid sheet geometry: ${path}`)
  }
  return { width, height, columns, count: columns * rows }
}

async function inspectAsset(asset: PaintAsset, preview: boolean) {
  const { policy, path, feature } = asset
  const source = await decode(ROOT + path)
  const baked = asset.baked ? await decode(asset.baked) : source
  const { width, height, columns, count } = layout(asset, source, baked)
  const ctx = surface(width, height)
  const previewContext = preview ? ctx : undefined
  const cells = []
  const issues: string[] = []
  for (let variant = 0; variant < count; variant++) {
    const x = variant % columns * width, y = Math.floor(variant / columns) * height
    const raw = pixels(ctx, source, x, y)
    const lit = source === baked ? raw : pixels(ctx, baked, x, y)
    const cell = policy.mode === 'magenta' ? inspectCell(asset, variant, raw, lit, previewContext) : undefined
    if (cell) cells.push(cell)
    const problems = cell?.issues ?? checkFixedCell(raw, lit)
    for (const issue of problems) issues.push(`#${variant}: ${issue}`)
  }
  const sample = preview && policy.mode === 'fixed' ? thumbnail(baked) : undefined
  ctx.canvas.width = 0
  return { path, feature, mode: policy.mode, hasBake: source !== baked, count, cells, sample, issues }
}

type AuditAsset = Awaited<ReturnType<typeof inspectAsset>>

/** Stream previews by asset. Keep the browser's status report free of image data. */
export async function auditPaint(emit?: (asset: AuditAsset) => Promise<void>) {
  const counts = { sources: 0, bakes: 0, fixed: 0, paintable: 0, finishes: 0 }
  const issues: string[] = []
  for (const asset of PAINT_ASSETS) {
    const result = await inspectAsset(asset, emit !== undefined)
    counts.sources++
    if (result.hasBake) counts.bakes++
    if (result.mode === 'fixed') counts.fixed++
    counts.paintable += result.cells.length
    for (const cell of result.cells) counts.finishes += cell.finishes.length
    for (const issue of result.issues) issues.push(`${result.path} ${issue}`)
    await emit?.(result)
  }
  return { counts, issues }
}
