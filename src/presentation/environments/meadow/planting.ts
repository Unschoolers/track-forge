import { createArtCanvas } from '../meadowBitmapArt'
import { SCENERY_SPRITE_SIZE, woodlandSheet } from '../sceneryBitmapArt'
import { fillArtEllipse, softArtShadow } from '../zoneArtMaterials'

type Context = CanvasRenderingContext2D
const HALF = .5
const DUSK = { point: 1.35, shoulder: .22, warm: '#ffe784a6', cool: '#eaff9482' }
const BED = { size: 72, birch: 1, floor: 3, fern: 0, daisy: 1, lupine: 3, shade: .71 }
const BIRCH = { silver: 0, gold: 1, lime: 2, olive: 3 }
const CUTS = {
  fern: [BED.floor, BED.fern], daisy: [BED.floor, BED.daisy], lupine: [BED.floor, BED.lupine],
  gold: [BED.birch, BIRCH.gold], silver: [BED.birch, BIRCH.silver], lime: [BED.birch, BIRCH.lime], olive: [BED.birch, BIRCH.olive],
} as const
type Plant = keyof typeof CUTS
const beds = { day: new Map<Plant, HTMLCanvasElement>(), night: new Map<Plant, HTMLCanvasElement>() }
const HEDGES = ['daisy', 'daisy', 'fern', 'lupine'] as const
const LEAVES = { x: 4, y: 6, rx: 62, ry: 47 }
const SPRAYS = {
  left: { x: -27, y: 9, size: 59 }, right: { x: 22, y: -11, size: 67 }, center: { x: 3, y: 6, size: 75 },
}

// A few small, isolated cutouts from the zone-only woodland sheet. Reuse
// them for the verge and gardens so no road segment has to tint foliage.
function cutout(kind: Plant, night: boolean): HTMLCanvasElement {
  const cache = night ? beds.night : beds.day
  const cached = cache.get(kind)
  if (cached) return cached
  const [row, column] = CUTS[kind]
  const { size } = BED
  const { canvas, context } = createArtCanvas(size)
  const px = SCENERY_SPRITE_SIZE
  context.drawImage(woodlandSheet(), column * px, row * px, px, px, 0, 0, size, size)
  if (night) {
    context.globalCompositeOperation = 'source-atop'
    context.fillStyle = '#05162999'
    context.fillRect(0, 0, size, size)
  }
  cache.set(kind, canvas)
  return canvas
}

export function plant(ctx: Context, kind: Plant, night: boolean, { x, y, size }: { x: number; y: number; size: number }): void {
  ctx.drawImage(cutout(kind, night), x - size * HALF, y - size * HALF, size, size)
}

export function drawHedgerow(ctx: Context, variant: number, night: boolean): void {
  softArtShadow(ctx, LEAVES, night, BED.shade)
  plant(ctx, 'fern', night, SPRAYS.left)
  plant(ctx, variant ? 'fern' : 'lupine', night, SPRAYS.right)
  plant(ctx, HEDGES[variant] ?? 'daisy', night, SPRAYS.center)
}

const BANK = { x: 3, y: 10, rx: 53, ry: 31, shade: .57, spark: 8 }
const FERN = { x: -13, y: 9, size: 62 }
const FLOWERS = { x: 22, y: 11, size: 48 }

export function drawRushBed(ctx: Context, variant: number, night: boolean): void {
  softArtShadow(ctx, BANK, night, BANK.shade)
  plant(ctx, 'fern', night, FERN)
  plant(ctx, HEDGES[variant] ?? 'fern', night, FLOWERS)
  if (night && variant === 0) meadowLight(ctx, FLOWERS.x, FLOWERS.y, BANK.spark, false)
}

export function meadowLight(ctx: Context, x: number, y: number, radius: number, warm: boolean): void {
  const halo = ctx.createRadialGradient(x, y, 0, x, y, radius)
  halo.addColorStop(0, '#fffbc9')
  halo.addColorStop(DUSK.shoulder, warm ? DUSK.warm : DUSK.cool)
  halo.addColorStop(1, warm ? '#ff942400' : '#deff6f00')
  fillArtEllipse(ctx, { x, y, rx: radius, ry: radius }, halo)
  fillArtEllipse(ctx, { x, y, rx: DUSK.point, ry: DUSK.point }, '#fffed8')
}
