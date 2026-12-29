import { dressFrontage } from './streetFittings'
import { drawDistrictLot } from './districtLots'
import { DISTRICT_ATLAS, districtRoof, type DistrictFeature } from './districtSheet'
import { districtSheet, SCENERY_SPRITE_SIZE } from './sceneryBitmapArt'
import { softArtShadow } from './zoneArtMaterials'

const HALF = .5
const CONTACT = { radius: .66, alpha: .92 }

/** Preserve the straight-down projection, including circular tanks, at every heading. */
export function drawDistrict(ctx: CanvasRenderingContext2D, feature: DistrictFeature, variant: number, night: boolean): void {
  const { x, y, side, cell } = districtRoof(feature, variant)
  const size = SCENERY_SPRITE_SIZE
  const left = cell % DISTRICT_ATLAS.columns * size
  const top = Math.floor(cell / DISTRICT_ATLAS.columns) * size
  drawDistrictLot(ctx, feature, variant, night)
  const radius = side * CONTACT.radius
  softArtShadow(ctx, { x, y, rx: radius, ry: radius }, night, CONTACT.alpha)
  ctx.drawImage(districtSheet(night), left, top, size, size, x - side * HALF, y - side * HALF, side, side)
  dressFrontage(ctx, feature, variant, night)
}
