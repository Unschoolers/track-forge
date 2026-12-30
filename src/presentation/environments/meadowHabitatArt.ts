import { raisedCutout } from './raisedCutout'
import { WORLD_LIGHTING } from '@/phaser/rendering/lighting'
import type { HabitatFeature } from './meadowHabitat'
import { SCENERY_SPRITE_SIZE, WOODLAND_ATLAS, woodlandSheet } from './sceneryBitmapArt'
import { softArtShadow } from './zoneArtMaterials'

const HALF = .5
const STAMP = { edge: -75, size: 150 }
const FLOOR_STYLES = { fern: 0, daisies: 1, log: 2, lupines: 3 }
const { fern, daisies, log, lupines } = FLOOR_STYLES
const SIDES = 2
const FORM = {
  pine: { row: 0, height: 26, width: 99, depth: 99, shade: .76, border: [fern, log, fern, fern] },
  birch: { row: 1, height: 17, width: 98, depth: 93, shade: .6, border: [daisies, fern, lupines, daisies] },
  outcrop: { row: 2, height: 8, width: 106, depth: 82, shade: .83, border: [fern, daisies, fern, lupines] },
}
const SHELF = {
  outcrop: { x: -24, y: 13, w: 78, h: 65, rise: 4 },
  pine: { x: -13, y: -9, w: 88, h: 86, rise: 7 },
  birch: { x: 19, y: -12, w: 78, h: 73, rise: 5 },
}
const FLOOR = { row: 3, size: 39, side: 37, drift: 11, y: 24, contact: { x: 0, y: 3, rx: 61, ry: 60 } }

function cell(ctx: CanvasRenderingContext2D, row: number, column: number, w: number, h: number): void {
  const px = SCENERY_SPRITE_SIZE
  ctx.drawImage(woodlandSheet(), column * px, row * px, px, px, -w * HALF, -h * HALF, w, h)
}

/** Tuck the forest floor under the silhouettes without adding placements. */
function understory(ctx: CanvasRenderingContext2D, feature: HabitatFeature, variant: number): void {
  const { side, drift, y, size, row } = FLOOR
  const sign = variant % SIDES ? 1 : -1
  ctx.save()
  ctx.translate(side * sign, y - drift * sign)
  cell(ctx, row, FORM[feature].border[variant] ?? fern, size, size)
  ctx.restore()
  ctx.save()
  ctx.translate(-side * sign, -y)
  cell(ctx, row, fern, size + drift, size)
  ctx.restore()
}

/** Project the real silhouette onto an empty stamp, then tint the finished
 * composition at night without allocating another full-size atlas. */
export function drawHabitat(ctx: CanvasRenderingContext2D, feature: HabitatFeature, variant: number, night: boolean, baseOnly = false): void {
  if (!Number.isInteger(variant) || variant < 0 || variant >= WOODLAND_ATLAS.columns) throw new Error('Unknown woodland variant')
  const { row, height, width, depth, shade } = FORM[feature]
  const sun = WORLD_LIGHTING.sunShadowDirection
  ctx.save()
  ctx.translate(sun.x * height, sun.y * height)
  cell(ctx, row, variant, width, depth)
  ctx.restore()
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = night ? 'rgba(0,7,18,.64)' : 'rgba(13,28,19,.49)'
  ctx.fillRect(STAMP.edge, STAMP.edge, STAMP.size, STAMP.size)
  ctx.globalCompositeOperation = 'destination-over'
  understory(ctx, feature, variant)
  softArtShadow(ctx, FLOOR.contact, night, shade)
  ctx.globalCompositeOperation = 'source-over'
  const shelf = SHELF[feature]
  ctx.save()
  ctx.translate(shelf.x, shelf.y)
  cell(ctx, row, (variant + 1) % WOODLAND_ATLAS.columns, shelf.w, shelf.h)
  ctx.restore()
  if (!baseOnly) raisedCutout(ctx, shelf.rise, night, () => cell(ctx, row, variant, width, depth))
  if (night) shadeHabitat(ctx)
}

export function drawHabitatTop(ctx: CanvasRenderingContext2D, feature: HabitatFeature, variant: number, night: boolean): void {
  const { row, width, depth } = FORM[feature]
  raisedCutout(ctx, SHELF[feature].rise, night, () => cell(ctx, row, variant, width, depth))
  if (night) shadeHabitat(ctx)
}

function shadeHabitat(ctx: CanvasRenderingContext2D): void {
  ctx.globalCompositeOperation = 'source-atop'
  ctx.fillStyle = 'rgba(5,22,41,.60)'
  ctx.fillRect(STAMP.edge, STAMP.edge, STAMP.size, STAMP.size)
}
