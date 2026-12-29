import { TAU } from '@/domain/config'
import { type GrassMaterial, PAINT_TILE_SIZE, type TextureChunk } from '@/domain/track/texturePaint'
import { mixDiffuse, smoothDiffuse } from '../groundDiffuseField'
import { createGroundTileRandom, type WorldBounds } from '../groundTexture'

const HALF = .5
const ROW_HASH = 0x9e3779b1
const NIGHT_OPACITY = .54
const DIFFUSE_PERIOD = { x: 293, y: 277 }
const TONE_SAMPLE = 8
const TONE_MARGIN = TONE_SAMPLE + TONE_SAMPLE
const TONE_SIZE = (PAINT_TILE_SIZE + TONE_MARGIN) / TONE_SAMPLE
const TONE_FREQUENCY = { broadX: 137, broadY: 77, fineX: 57, fineY: 42, broadWeight: .74 }
const TONE_HASH = { x: 0x27d4eb2d, y: 0x165667b1, mix: 0x85ebca6b, shift: 16, range: 0x1_0000_0000 }
const PIXEL = { stride: 4, green: 1, blue: 2, alpha: 3 }
const STRAW = { spacing: 25, extent: 12, salt: 0x52a7, blades: 7, fan: 1.45, spread: 6, minLength: 2.4,
  lengthRange: 4.8, bend: .67, width: .69, colors: ['#a69254a6', '#e9cf8687', '#f6dc9c9c', '#c6a25d9e'] } as const
const BLOOMS = { chance: .15, count: 3, spacing: 9, minRadius: .55, radiusRange: .48, petals: 5,
  blueChance: .38, cream: '#f5e7b9c9', gold: '#b98934c9', blue: '#829dccc9', blueCenter: '#536681ac' } as const
const LOAM = { spacing: 26, extent: 8, salt: 0xc10d, clods: 4, spread: 9, minRadius: .52, radiusRange: 1.32,
  flatten: .65, colors: ['#3d2c2099', '#9c6d4c9c', '#b4855ea6'], leafChance: .37,
  leafColors: ['#a8754699', '#be956299', '#664e329e'], leafLength: 2.75, leafWidth: .77 } as const
const GRAVEL = { spacing: 18, extent: 8, salt: 0xca17, chips: 3, spread: 7, minSize: .56, sizeRange: 1.87,
  colors: ['#15352c66', '#cec0a39c', '#e7d8baa6', '#a59d879c'], face: '#f5e5c978' } as const
const TONES = {
  0: { cool: { red: 75, green: 102, blue: 44 }, warm: { red: 231, green: 181, blue: 94 }, opacity: 117 },
  1: { cool: { red: 59, green: 37, blue: 26 }, warm: { red: 170, green: 119, blue: 82 }, opacity: 107 },
  2: { cool: { red: 77, green: 75, blue: 67 }, warm: { red: 215, green: 191, blue: 155 }, opacity: 96 },
} as const
let toneSurface: { ctx: CanvasRenderingContext2D; image: ImageData } | undefined

interface Lattice {
  readonly spacing: number
  readonly extent: number
  readonly salt: number
}

export interface PaintRegion {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

interface FinishViewport {
  readonly left: number
  readonly top: number
  readonly bounds: WorldBounds
}

interface BrushFinish {
  readonly scale: number
  readonly region: PaintRegion
  readonly night?: boolean
}

type Random = () => number
type Palette = readonly [string, ...string[]]

function paletteColor(colors: Palette, random: Random): string {
  return colors[Math.floor(random() * colors.length)] ?? colors[0]
}

/** Seed and visit the same world cells in painter order along both sides of a seam. */
function visitCells({ left, top, bounds }: FinishViewport, { spacing, extent, salt }: Lattice,
  draw: (x: number, y: number, random: Random) => void): void {
  const minColumn = Math.floor((bounds.left - extent) / spacing)
  const maxColumn = Math.floor((bounds.right + extent) / spacing)
  const minRow = Math.floor((bounds.top - extent) / spacing)
  const maxRow = Math.floor((bounds.bottom + extent) / spacing)
  for (let row = minRow; row <= maxRow; row++) {
    const rowSalt = Math.imul(row, ROW_HASH) ^ salt
    for (let column = minColumn; column <= maxColumn; column++) {
      const random = createGroundTileRandom(column, rowSalt)
      const x = (column + random()) * spacing
      const y = (row + random()) * spacing
      if (x < bounds.left - extent || x > bounds.right + extent || y < bounds.top - extent || y > bounds.bottom + extent) continue
      draw(x - left, y - top, random)
    }
  }
}

function createToneSurface() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = TONE_SIZE
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Could not prepare Meadow brush colors')
  return { ctx, image: ctx.createImageData(TONE_SIZE, TONE_SIZE) }
}

function toneSeed(x: number, y: number): number {
  const seed = Math.imul(x, TONE_HASH.x) ^ Math.imul(y, TONE_HASH.y)
  return (Math.imul(seed ^ (seed >>> TONE_HASH.shift), TONE_HASH.mix) >>> 0) / TONE_HASH.range
}

function toneAt(x: number, y: number): number {
  const left = Math.floor(x), top = Math.floor(y)
  const u = smoothDiffuse(x - left), v = smoothDiffuse(y - top)
  return mixDiffuse(mixDiffuse(toneSeed(left, top), toneSeed(left + 1, top), u),
    mixDiffuse(toneSeed(left, top + 1), toneSeed(left + 1, top + 1), u), v)
}

/** Each edge includes the neighboring sample center, so the bitmap
 * filter sees the same hues on both sides of the tile boundary. */
function paintSwaths(dst: CanvasRenderingContext2D, { left, top }: FinishViewport, id: GrassMaterial): void {
  toneSurface ??= createToneSurface()
  const { ctx, image } = toneSurface
  const { cool, warm, opacity } = TONES[id]
  let offset = 0
  for (let row = 0; row < TONE_SIZE; row++) {
    const y = top + (row - HALF) * TONE_SAMPLE
    for (let column = 0; column < TONE_SIZE; column++) {
      const x = left + (column - HALF) * TONE_SAMPLE
      const broad = toneAt((x + y * HALF) / TONE_FREQUENCY.broadX, y / TONE_FREQUENCY.broadY)
      const fine = toneAt(x / TONE_FREQUENCY.fineX, (y - x * HALF) / TONE_FREQUENCY.fineY)
      const tone = mixDiffuse(fine, broad, TONE_FREQUENCY.broadWeight)
      image.data[offset] = mixDiffuse(cool.red, warm.red, tone)
      image.data[offset + PIXEL.green] = mixDiffuse(cool.green, warm.green, tone)
      image.data[offset + PIXEL.blue] = mixDiffuse(cool.blue, warm.blue, tone)
      image.data[offset + PIXEL.alpha] = Math.abs(tone + tone - 1) * opacity
      offset += PIXEL.stride
    }
  }
  ctx.putImageData(image, 0, 0)
  const width = PAINT_TILE_SIZE + TONE_MARGIN
  dst.drawImage(ctx.canvas, -TONE_SAMPLE, -TONE_SAMPLE, width, width)
}

function paintStraw(ctx: CanvasRenderingContext2D, x: number, y: number, random: Random): void {
  const heading = random() * TAU
  ctx.lineWidth = STRAW.width
  ctx.strokeStyle = paletteColor(STRAW.colors, random)
  ctx.beginPath()
  for (let blade = 0; blade < STRAW.blades; blade++) {
    const left = x + (random() - HALF) * STRAW.spread
    const top = y + (random() - HALF) * STRAW.spread
    const angle = heading + (random() - HALF) * STRAW.fan
    const length = STRAW.minLength + random() * STRAW.lengthRange
    const dx = Math.cos(angle) * length, dy = Math.sin(angle) * length
    ctx.moveTo(left, top)
    ctx.quadraticCurveTo(left + dx * STRAW.bend - dy * HALF, top + dy * STRAW.bend + dx * HALF, left + dx, top + dy)
  }
  ctx.stroke()
  if (random() < BLOOMS.chance) paintWildflowers(ctx, x, y, random)
}

function paintWildflowers(ctx: CanvasRenderingContext2D, x: number, y: number, random: Random): void {
  // One species per small group, with quiet gaps between flowering bunches.
  const blue = random() < BLOOMS.blueChance
  for (let i = 0; i < BLOOMS.count; i++) {
    const centerX = x + (random() - HALF) * BLOOMS.spacing
    const centerY = y + (random() - HALF) * BLOOMS.spacing
    const radius = BLOOMS.minRadius + random() * BLOOMS.radiusRange
    const petal = radius * HALF
    const turn = random() * TAU
    ctx.fillStyle = blue ? BLOOMS.blue : BLOOMS.cream
    ctx.beginPath()
    for (let lobe = 0; lobe < BLOOMS.petals; lobe++) {
      const angle = turn + lobe * TAU / BLOOMS.petals
      const tipX = centerX + Math.cos(angle) * radius
      const tipY = centerY + Math.sin(angle) * radius
      ctx.moveTo(tipX + petal, tipY)
      ctx.arc(tipX, tipY, petal, 0, TAU)
    }
    ctx.fill()
    ctx.fillStyle = blue ? BLOOMS.blueCenter : BLOOMS.gold
    ctx.beginPath()
    ctx.arc(centerX, centerY, petal, 0, TAU)
    ctx.fill()
  }
}

function paintLoam(ctx: CanvasRenderingContext2D, x: number, y: number, random: Random): void {
  for (let i = 0; i < LOAM.clods; i++) {
    const left = x + (random() - HALF) * LOAM.spread
    const top = y + (random() - HALF) * LOAM.spread
    const radius = LOAM.minRadius + random() * LOAM.radiusRange
    ctx.fillStyle = paletteColor(LOAM.colors, random)
    ctx.beginPath()
    ctx.ellipse(left, top, radius, radius * LOAM.flatten, random() * TAU, 0, TAU)
    ctx.fill()
  }
  if (random() >= LOAM.leafChance) return
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(random() * TAU)
  ctx.fillStyle = paletteColor(LOAM.leafColors, random)
  ctx.beginPath()
  ctx.moveTo(-LOAM.leafLength, 0)
  ctx.quadraticCurveTo(0, -LOAM.leafWidth, LOAM.leafLength, -LOAM.leafWidth)
  ctx.quadraticCurveTo(LOAM.leafWidth, LOAM.leafWidth, 0, LOAM.leafWidth)
  ctx.fill()
  ctx.restore()
}

function paintGravel(ctx: CanvasRenderingContext2D, x: number, y: number, random: Random): void {
  for (let i = 0; i < GRAVEL.chips; i++) {
    const dx = (random() - HALF) * GRAVEL.spread
    const dy = (random() - HALF) * GRAVEL.spread
    const size = GRAVEL.minSize + random() * GRAVEL.sizeRange
    const width = size * (HALF + random() * HALF)
    ctx.save()
    ctx.translate(x + dx, y + dy)
    ctx.rotate(random() * TAU)
    ctx.fillStyle = paletteColor(GRAVEL.colors, random)
    ctx.beginPath()
    ctx.moveTo(-size, -width * HALF)
    ctx.lineTo(size * HALF, -width)
    ctx.lineTo(size, width * HALF)
    ctx.lineTo(-size * HALF, width)
    ctx.fill()
    ctx.fillStyle = GRAVEL.face
    ctx.beginPath()
    ctx.moveTo(-size, -width * HALF)
    ctx.lineTo(size * HALF, -width)
    ctx.lineTo(0, width * HALF)
    ctx.fill()
    ctx.restore()
  }
}

const DETAIL = {
  0: { lattice: STRAW, paint: paintStraw },
  1: { lattice: LOAM, paint: paintLoam },
  2: { lattice: GRAVEL, paint: paintGravel },
} as const

/** Local pixels represent the same world area at each bake resolution. The
 * caller masks the diffuse and these accents together before compositing. */
function paintMeadowBrushFinish(ctx: CanvasRenderingContext2D, id: GrassMaterial,
  chunk: Pick<TextureChunk, 'x' | 'y'>, { scale, region, night = false }: BrushFinish): void {
  const left = chunk.x * PAINT_TILE_SIZE, top = chunk.y * PAINT_TILE_SIZE
  const bounds = {
    left: left + region.x / scale, top: top + region.y / scale,
    right: left + (region.x + region.width) / scale, bottom: top + (region.y + region.height) / scale,
  }
  const viewport = { left, top, bounds }
  const { lattice, paint } = DETAIL[id]
  ctx.save()
  ctx.scale(scale, scale)
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = night ? NIGHT_OPACITY : 1
  paintSwaths(ctx, viewport, id)
  visitCells(viewport, lattice, (x, y, random) => paint(ctx, x, y, random))
  ctx.restore()
}

/** Translate the original lit source in world space. Diffuse repeat periods
 * differ from the chunk grid and neither axis rotates or reflects the lighting. */
export function paintMeadowBrush(ctx: CanvasRenderingContext2D, source: HTMLCanvasElement | HTMLImageElement,
  id: GrassMaterial, chunk: Pick<TextureChunk, 'x' | 'y'>, options: BrushFinish): void {
  const pattern = ctx.createPattern(source, 'repeat')
  if (!pattern) throw new Error('Could not repeat the Meadow brush material')
  const { scale, region } = options
  pattern.setTransform({
    a: DIFFUSE_PERIOD.x * scale / source.width,
    d: DIFFUSE_PERIOD.y * scale / source.height,
    e: 0 - (chunk.x * PAINT_TILE_SIZE % DIFFUSE_PERIOD.x) * scale,
    f: 0 - (chunk.y * PAINT_TILE_SIZE % DIFFUSE_PERIOD.y) * scale,
  })
  ctx.fillStyle = pattern
  ctx.fillRect(region.x, region.y, region.width, region.height)
  paintMeadowBrushFinish(ctx, id, chunk, options)
}
