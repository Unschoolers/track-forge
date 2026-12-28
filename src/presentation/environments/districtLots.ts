import type { DistrictFeature } from './districtSheet'
import { environmentPaintMaterial } from './grassPaintMaterials'
import { createGroundTileRandom } from './groundTexture'
import { getSceneryBitmap, propSpriteKind, treeSpriteKind, type ScenerySpriteKind } from './sceneryBitmapArt'
import { SCENERY_VARIANTS } from '@/domain/track/sceneryTransform'
import { softArtShadow } from './zoneArtMaterials'

const HALF = .5
const COURT = {
  'old-town-block': { tile: 1, top: -57, color: '#413226', edge: '#b9a388' },
  'downtown-block': { tile: 0, top: -59, color: '#313d48', edge: '#b6bcbc' },
  'freight-block': { tile: 2, top: -55, color: '#252e33', edge: '#968971' },
} as const
const SURFACE = {
  left: -49, width: 98, bottom: 29, coping: 1.7, shade: 3, sample: 376, shift: 153,
  day: .74, night: .28, blue: '#081630', nightEdge: '#505865', shadow: 'rgba(11,17,25,.52)',
}
const BORDER = { x: 44, y: -48, width: 87, depth: 13, step: 10, min: 16, range: 12, jitter: 4, seed: 78131 }
const GROVE = { x: 30, y: -43, size: 48, alternate: 32, offset: 8, flower: 17, front: 24, side: 43, corner: 15 }
const PLAZA = { side: 42, size: 26, upper: -31, lower: 17, planter: 13, lamp: 3, trim: 1.3, span: 65 }
const SERVICE = { x: -43, y: -50, width: 86, depth: 7, hatch: 6, strip: 3, stripe: 2, pipe: 2, pipeOffset: 4, ties: 15 }
const SHADOW = { dx: 3, dy: 5, width: .57, height: .43, shade: .78 }
const SIDES = [-1, 1]

function paving(ctx: CanvasRenderingContext2D, feature: DistrictFeature, variant: number, night: boolean): void {
  const { tile, top, color, edge } = COURT[feature]
  const { left, width, bottom, coping, shade, sample, shift, day, night: dim, blue, nightEdge, shadow } = SURFACE
  const height = bottom - top
  ctx.fillStyle = shadow
  ctx.fillRect(left + shade, top + shade, width, height)
  ctx.fillStyle = night ? nightEdge : edge
  ctx.fillRect(left, top, width, height)
  ctx.fillStyle = night ? blue : color
  const inset = [left + coping, top + coping, width - coping - coping, height - coping] as const
  ctx.fillRect(...inset)
  const texture = environmentPaintMaterial(tile, false, 'cityscape')
  const offset = variant * shift % (texture.width - sample)
  ctx.globalAlpha = night ? dim : day
  ctx.drawImage(texture, offset, offset, sample, sample, ...inset)
  ctx.globalAlpha = 1
}

function greenery(ctx: CanvasRenderingContext2D, frame: ScenerySpriteKind, night: boolean, [x, y, size]: readonly [number, number, number]): void {
  const image = getSceneryBitmap(frame, night)
  if (!image) throw new Error('District planting needs the loaded scenery atlas')
  const shadow = { x: x + SHADOW.dx, y: y + SHADOW.dy, rx: size * SHADOW.width, ry: size * SHADOW.height }
  softArtShadow(ctx, shadow, night, SHADOW.shade)
  ctx.drawImage(image, x - size * HALF, y - size * HALF, size, size)
}

function garden(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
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

function serviceLane(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const { x, y, width, depth, hatch, strip, stripe, pipe, pipeOffset, ties } = SERVICE
  ctx.fillStyle = night ? '#09121c' : '#272b2e'
  ctx.fillRect(x, y, width, depth)
  ctx.fillStyle = night ? '#af8239' : '#dfa63d'
  for (let px = x; px < x + width; px += hatch) ctx.fillRect(px, y, strip, stripe)
  ctx.fillStyle = night ? '#535f68' : '#adaba3'
  ctx.fillRect(x, y + pipeOffset, width, pipe)
  ctx.fillStyle = night ? '#2d343c' : '#665f53'
  for (let px = x + variant; px < x + width; px += ties) ctx.fillRect(px, y, stripe, depth)
}

/** Part of the cached building stamp. No extra zone items or per-frame work. */
export function drawDistrictLot(ctx: CanvasRenderingContext2D, feature: DistrictFeature, variant: number, night: boolean): void {
  ctx.imageSmoothingQuality = 'high'
  paving(ctx, feature, variant, night)
  if (feature === 'old-town-block') garden(ctx, variant, night)
  else if (feature === 'downtown-block') plaza(ctx, variant, night)
  else serviceLane(ctx, variant, night)
}
