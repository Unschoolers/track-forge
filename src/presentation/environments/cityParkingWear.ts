import { PAINT_TILE_SIZE, type TextureChunk } from '@/domain/track/texturePaint'
import { createGroundTileRandom } from './groundTexture'

const LOT = { bays: 10, rows: 2, drainChance: .28, salt: 0x6a09e667, mix: 0x9e3779b1 }
const GRATE = { width: 11, height: 6, inset: .7, spacing: 1.4, slot: .75 }
const OIL = { drops: 6, spread: 4, radius: 3.6, squash: .68 }
const FULL_TURN = Math.PI + Math.PI
const HALF = .5
const BAY = PAINT_TILE_SIZE / LOT.bays
const AISLE = PAINT_TILE_SIZE / LOT.rows

function drain(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  const { width, height, inset, spacing, slot } = GRATE
  ctx.fillStyle = '#393837'
  ctx.fillRect(x, y, width, height)
  ctx.fillStyle = '#8b7965'
  ctx.fillRect(x + inset, y + inset, width - inset - inset, height - inset - inset)
  ctx.fillStyle = '#242625'
  for (let dx = spacing; dx < width - inset; dx += spacing) {
    ctx.fillRect(x + dx, y + inset, slot, height - inset - inset)
  }
}

// Flips depend on one axis each so adjacent tiles always share their edge.
export function parkingLayout({ x, y }: Pick<TextureChunk, 'x' | 'y'>) {
  const flipX = Math.imul(x, LOT.mix) < 0
  const flipY = Math.imul(y, LOT.mix) < 0
  const random = createGroundTileRandom(x, Math.imul(y, LOT.mix) ^ LOT.salt)
  const drainX = random() < LOT.drainChance ? BAY + random() * (PAINT_TILE_SIZE - BAY - BAY) : undefined
  const oilX = BAY * (1 + Math.floor(random() * (LOT.bays - 1)))
  const oilY = AISLE * (HALF + Math.floor(random() * LOT.rows)) + (random() - HALF) * BAY
  return { flipX, flipY, drainX, oilX, oilY, random }
}

// Draw only while building an asphalt tile, before its paint mask and night tint.
export function drawCityParking(ctx: CanvasRenderingContext2D, source: CanvasImageSource, chunk: TextureChunk, size: number): void {
  const { flipX, flipY, drainX, oilX, oilY, random } = parkingLayout(chunk)
  ctx.save()
  ctx.transform(flipX ? -1 : 1, 0, 0, flipY ? -1 : 1, flipX ? size : 0, flipY ? size : 0)
  ctx.drawImage(source, 0, 0, size, size)
  ctx.globalCompositeOperation = 'source-over'
  ctx.scale(size / PAINT_TILE_SIZE, size / PAINT_TILE_SIZE)
  if (drainX !== undefined) drain(ctx, drainX, AISLE - GRATE.height * HALF)
  ctx.fillStyle = 'rgba(29, 25, 23, .24)'
  for (let i = 0; i < OIL.drops; i++) {
    const radius = OIL.radius * random()
    ctx.beginPath()
    ctx.ellipse(oilX + (random() - HALF) * OIL.spread, oilY + (random() - HALF) * BAY, radius, radius * OIL.squash, 0, 0, FULL_TURN)
    ctx.fill()
  }
  ctx.restore()
}
