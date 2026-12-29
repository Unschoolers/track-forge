import { houseGround } from './houseDetails'
import type { DistrictFeature } from './districtSheet'
import { environmentPaintMaterial } from './grassPaintMaterials'
import { createGroundTileRandom } from './groundTexture'
import { getSceneryBitmap, propSpriteKind, treeSpriteKind, type ScenerySpriteKind } from './sceneryBitmapArt'
import { SCENERY_VARIANTS, type SceneryVariant } from '@/domain/track/sceneryTransform'
import { softArtShadow } from './zoneArtMaterials'

const HALF = .5
const COURT = {
  'old-town-block': { tile: 1, color: '#674931', shade: '#18212b' },
  'downtown-block': { tile: 0, color: '#646862', shade: '#111f35' },
  // Unmarked loading slabs beneath the apron stripes and truck ruts.
  'freight-block': { tile: 0, color: '#1d2223', shade: '#101826' },
} as const
const RAIL_CLEARANCE = .31
const SURFACE = {
  edge: 74, top: -74, bottom: 33, sample: 522, shift: 153, day: .68, night: .21,
  opacity: .42, solid: .26, rear: .33, front: .90,
}
const CLEAR = 'rgba(0,0,0,0)'
const WEAR = {
  edge: 46, rear: -39, curb: 48, sample: 300, seed: 7315, repair: 16,
  day: .29, night: .095, chipCount: 26, chipWidth: 3.5, chipHeight: 1.4, spread: 4, near: 32,
  leftTrack: -7, rightTrack: 6, width: 2.8, head: 9, run: 34, offset: 8, trail: 24,
}
const BORDER = { x: 44, y: -48, width: 87, depth: 13, step: 10, min: 16, range: 12, jitter: 4, seed: 78131 }
const GROVE = { x: 30, y: -43, size: 48, alternate: 32, offset: 8, flower: 17, front: 24, side: 43, corner: 15 }
const PLAZA = { side: 42, size: 35, upper: -31, lower: 17, planter: 19, lamp: 3, trim: 1.3, span: 58 }
const SHADOW = { dx: 3, dy: 5, width: .57, height: .43, shade: .78 }
const SIDES = [-1, 1]

// First layer on the empty district stamp. Overlap neighboring yards
// without leaving a hard rectangle where the street ends.
function fadePaving(ctx: CanvasRenderingContext2D, freight: boolean): void {
  const { edge, top, bottom, solid, rear, front } = SURFACE
  const across = ctx.createLinearGradient(-edge, 0, edge, 0)
  const along = ctx.createLinearGradient(0, top, 0, bottom)
  across.addColorStop(0, CLEAR)
  across.addColorStop(solid, '#000')
  across.addColorStop(1 - solid, '#000')
  across.addColorStop(1, CLEAR)
  along.addColorStop(freight ? RAIL_CLEARANCE : 0, CLEAR)
  along.addColorStop(freight ? HALF : rear, '#000')
  along.addColorStop(front, '#000')
  along.addColorStop(1, CLEAR)
  ctx.globalCompositeOperation = 'destination-in'
  for (const mask of [across, along]) {
    ctx.fillStyle = mask
    ctx.fillRect(-edge, top, edge + edge, bottom - top)
  }
  ctx.globalCompositeOperation = 'source-over'
}

function paving(ctx: CanvasRenderingContext2D, feature: DistrictFeature, variant: number, night: boolean) {
  const { tile, color, shade } = COURT[feature]
  const { edge, top, bottom, sample, shift, day, night: dim } = SURFACE
  const area = [-edge, top, edge + edge, bottom - top] as const
  ctx.globalAlpha = SURFACE.opacity
  ctx.fillStyle = night ? shade : color
  ctx.fillRect(...area)
  const texture = environmentPaintMaterial(tile, false, 'cityscape')
  const offset = variant * shift % (texture.width - sample)
  ctx.globalAlpha = SURFACE.opacity * (night ? dim : day)
  ctx.drawImage(texture, offset, offset, sample, sample, ...area)
  ctx.globalAlpha = 1
  fadePaving(ctx, feature === 'freight-block')
  return texture
}

function greenery(ctx: CanvasRenderingContext2D, frame: ScenerySpriteKind, night: boolean, [x, y, size]: readonly [number, number, number]): void {
  const image = getSceneryBitmap(frame, night)
  if (!image) throw new Error('District planting needs the loaded scenery atlas')
  const shadow = { x: x + SHADOW.dx, y: y + SHADOW.dy, rx: size * SHADOW.width, ry: size * SHADOW.height }
  softArtShadow(ctx, shadow, night, SHADOW.shade)
  ctx.drawImage(image, x - size * HALF, y - size * HALF, size, size)
}

const HEDGE = { rear: -38, step: 13, drift: 5, size: 21, foot: 12, canopy: 34, x: 49 }

function sideGarden(ctx: CanvasRenderingContext2D, sign: number, style: SceneryVariant, night: boolean): void {
  const { rear, step, drift, size, foot, canopy, x } = HEDGE
  const shrub = propSpriteKind('grass-shrub', style)
  for (let y = rear; y < foot; y += step) {
    greenery(ctx, shrub, night, [sign * GROVE.side + drift * Math.sin(y + style), y, size])
  }
  greenery(ctx, treeSpriteKind('summer', style), night, [sign * x, rear + step, canopy])
}

function garden(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  houseGround(ctx, variant, night)
  const { x, y, width, depth, step, min, range, jitter, seed } = BORDER
  const random = createGroundTileRandom(variant, seed)
  ctx.fillStyle = night ? '#14222a' : '#424929'
  ctx.fillRect(-x, y - depth * HALF, width, depth)
  for (let u = -x; u < x; u += step) {
    const index = Math.floor(random() * SCENERY_VARIANTS.length)
    const shrub = propSpriteKind('grass-shrub', SCENERY_VARIANTS[index] ?? 1)
    greenery(ctx, shrub, night, [u, y + random() * jitter, min + random() * range])
  }
  const side = variant % SIDES.length ? 1 : -1
  const offset = random() * GROVE.offset
  const season = variant % SCENERY_VARIANTS.length ? 'summer' : 'spring'
  const style = SCENERY_VARIANTS[variant % SCENERY_VARIANTS.length] ?? 1
  greenery(ctx, treeSpriteKind(season, style), night, [side * (GROVE.x - offset), GROVE.y, GROVE.size + offset])
  greenery(ctx, treeSpriteKind('summer', style), night, [-side * GROVE.x, GROVE.y + offset, GROVE.alternate + offset])
  if (style % SIDES.length === 0) sideGarden(ctx, -1, style, night)
  const corner = -side * GROVE.side
  greenery(ctx, propSpriteKind('grass-shrub', style), night, [corner, GROVE.front, GROVE.flower])
  greenery(ctx, propSpriteKind('grass-wildflowers', style), night, [corner, GROVE.front, GROVE.corner])
}

function plaza(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const { side, size, upper, lower, planter, lamp, trim, span } = PLAZA
  const style = SCENERY_VARIANTS[variant] ?? 1
  for (const sign of SIDES) {
    const x = side * sign
    ctx.fillStyle = night ? '#f0b86c' : '#d6cdb7'
    ctx.fillRect(x, upper, trim, span)
    ctx.fillRect(x - lamp, lower, lamp + lamp, lamp)
    ctx.fillStyle = night ? '#18202a' : '#454d47'
    ctx.fillRect(x - planter * HALF, upper, planter, lower - upper)
    const canopy = treeSpriteKind('summer', style)
    const shrub = propSpriteKind('grass-shrub', style)
    const front = sign === 1
    greenery(ctx, front ? shrub : canopy, night, [x, upper, front ? planter : size])
    greenery(ctx, front ? canopy : shrub, night, [x, lower, front ? size : planter])
  }
}

// A small planted bed fills the space below city canopies. It shares
// the tree's footprint and rotates with it, including in the flyover.
const BED = { x: 35, y: 21, broad: 44, small: 31, bloom: 27 }
export function plantStreetTree(ctx: CanvasRenderingContext2D, style: SceneryVariant, night: boolean): void {
  const { x, y, broad, small, bloom } = BED
  const side = style % SIDES.length ? 1 : -1
  const bush = propSpriteKind('grass-shrub', style)
  greenery(ctx, bush, night, [-x, side * y, broad])
  greenery(ctx, bush, night, [-y, side * x, small])
  greenery(ctx, propSpriteKind('grass-wildflowers', style), night, [-x, side * x, bloom])
  greenery(ctx, bush, night, [x, -side * y, small])
}

/** A thin layer over the kerb and apron breaks up fresh paint. It is
 * part of the shared lot stamp, so camera movement never reseeds it. */
function streetWear(ctx: CanvasRenderingContext2D, feature: DistrictFeature, variant: number, night: boolean, texture: ReturnType<typeof environmentPaintMaterial>): void {
  const { edge, rear, curb, sample, seed, repair, chipCount, chipWidth, chipHeight, spread, near } = WEAR
  const random = createGroundTileRandom(variant, seed)
  const freight = feature === 'freight-block'
  const residential = feature === 'old-town-block'
  const start = freight ? rear : near
  ctx.save()
  ctx.globalAlpha = night ? WEAR.night : WEAR.day
  const offset = Math.floor(random() * (texture.width - sample))
  ctx.drawImage(texture, offset, texture.height - sample, sample, sample, -edge, start, edge + edge, curb - start)
  ctx.globalAlpha = 1
  ctx.fillStyle = residential ? '#4c572d69' : '#2b30374d'
  const seam = residential ? near : curb
  for (let i = 0; i < chipCount; i++) {
    const x = (random() - HALF) * (edge + edge)
    ctx.fillRect(x, seam - random() * spread, chipWidth * random(), chipHeight * random())
  }
  if (freight) truckWear(ctx, variant)
  else if (!residential) {
    ctx.fillStyle = '#332f2c2b'
    ctx.fillRect(offset % edge - edge, near, repair, curb - near)
  }
  ctx.restore()
}

function truckWear(ctx: CanvasRenderingContext2D, variant: number): void {
  const { leftTrack, rightTrack, width, head, run, offset, trail } = WEAR
  const approach = variant % SIDES.length ? trail : -offset
  ctx.fillStyle = '#11172244'
  for (const x of [leftTrack, rightTrack]) ctx.fillRect(approach + x, head, width, run)
}

/** Part of the cached building stamp. No extra zone items or per-frame work. */
export function drawDistrictLot(ctx: CanvasRenderingContext2D, feature: DistrictFeature, variant: number, night: boolean): void {
  ctx.imageSmoothingQuality = 'high'
  const texture = paving(ctx, feature, variant, night)
  streetWear(ctx, feature, variant, night, texture)
  if (feature === 'old-town-block') garden(ctx, variant, night)
  else if (feature === 'downtown-block') plaza(ctx, variant, night)
}
