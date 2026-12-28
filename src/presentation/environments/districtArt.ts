import { dressFrontage } from './streetFittings'
import { drawDistrictLot } from './districtLots'
import { DISTRICT_ATLAS, DISTRICT_LOTS, type DistrictFeature } from './districtSheet'
import { districtSheet, SCENERY_SPRITE_SIZE } from './sceneryBitmapArt'
import { softArtShadow } from './zoneArtMaterials'

const HALF = .5
const CONTACT = { y: 22, width: .59, depth: 17, alpha: .91 }

/** Anchor the front at the walk. A tower extends back into its lot. */
export function drawDistrict(ctx: CanvasRenderingContext2D, feature: DistrictFeature, variant: number, night: boolean): void {
  const { first, count, width, depth, entrance } = DISTRICT_LOTS[feature]
  if (!Number.isInteger(variant) || variant < 0 || variant >= count) throw new Error('Unknown district building variant')
  const cell = first + variant
  const size = SCENERY_SPRITE_SIZE
  const left = cell % DISTRICT_ATLAS.columns * size
  const top = Math.floor(cell / DISTRICT_ATLAS.columns) * size
  drawDistrictLot(ctx, feature, variant, night)
  softArtShadow(ctx, { x: 0, y: CONTACT.y, rx: width * CONTACT.width, ry: CONTACT.depth }, night, CONTACT.alpha)
  ctx.drawImage(districtSheet(night), left, top, size, size, -width * HALF, entrance - depth, width, depth)
  dressFrontage(ctx, feature, variant, night)
}
