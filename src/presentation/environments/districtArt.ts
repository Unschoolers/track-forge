import { drawDistrictNeon } from './districtNeon'
import { dressFrontage } from './streetFittings'
import { drawDistrictLot } from './districtLots'
import { districtRoof, type DistrictFeature } from './districtSheet'
import { mixDistrictCell } from './districtPaint'
import { softArtShadow } from './zoneArtMaterials'
import { drawDistrictDetails } from './cityscape/districtDetails'

const HALF = .5
const CONTACT = { radius: .66, alpha: .92 }

/** Preserve the straight-down projection, including circular tanks, at every heading. */
export function drawDistrict(ctx: CanvasRenderingContext2D, feature: DistrictFeature, variant: number, night: boolean, finish = 0): void {
  const roof = districtRoof(feature, variant)
  const { x, y, side, cell } = roof
  drawDistrictLot(ctx, feature, variant, night, finish)
  const radius = side * CONTACT.radius
  softArtShadow(ctx, { x, y, rx: radius, ry: radius }, night, CONTACT.alpha)
  ctx.drawImage(mixDistrictCell(feature, cell, finish, night), x - side * HALF, y - side * HALF, side, side)
  drawDistrictDetails(ctx, feature, roof, finish, night)
  dressFrontage(ctx, feature, variant, night, finish)
  if (night) drawDistrictNeon(ctx, feature, variant, finish)
}
