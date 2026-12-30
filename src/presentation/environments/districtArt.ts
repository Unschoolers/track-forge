import { districtAccent, drawDistrictNeon, drawEntranceNeon, drawTowerNeon } from './districtNeon'
import { dressFrontage } from './streetFittings'
import { drawDistrictLot } from './districtLots'
import { districtRoof, type DistrictFeature } from './districtSheet'
import { mixDistrictCell } from './districtPaint'
import { softArtShadow } from './zoneArtMaterials'
import { drawDistrictDetails } from './cityscape/districtDetails'

const HALF = .5
const CONTACT = { radius: .66, alpha: .92 }

type Context = CanvasRenderingContext2D

function drawPlaza(ctx: Context, feature: DistrictFeature, variant: number, night: boolean, finish: number) {
  const roof = districtRoof(feature, variant)
  const { x, y, side } = roof
  drawDistrictLot(ctx, feature, variant, night, finish)
  const radius = side * CONTACT.radius
  softArtShadow(ctx, { x, y, rx: radius, ry: radius }, night, CONTACT.alpha)
  return roof
}

export function drawDistrictBase(ctx: Context, feature: DistrictFeature, variant: number, night: boolean, finish: number): void {
  drawPlaza(ctx, feature, variant, night, finish)
  dressFrontage(ctx, feature, variant, night, finish)
  const color = night && districtAccent(feature, variant, finish)
  if (color) drawEntranceNeon(ctx, color)
}

export function drawRoofCell(ctx: Context, feature: DistrictFeature, roof: ReturnType<typeof districtRoof>, night: boolean, finish: number): void {
  const { x, y, side, cell } = roof
  ctx.drawImage(mixDistrictCell(feature, cell, finish, night), x - side * HALF, y - side * HALF, side, side)
}

/** Preserve the straight-down projection, including circular tanks, at every heading. */
export function drawDistrict(ctx: Context, feature: DistrictFeature, variant: number, night: boolean, finish = 0): void {
  const roof = drawPlaza(ctx, feature, variant, night, finish)
  drawRoofCell(ctx, feature, roof, night, finish)
  drawDistrictDetails(ctx, feature, roof, { night, finish, layer: 'complete' })
  dressFrontage(ctx, feature, variant, night, finish)
  if (night) drawDistrictNeon(ctx, feature, variant, finish)
}

/** Fixed roof under the moving fittings, or the complete roof in a still race. */
export function drawDistrictBody(
  ctx: Context, feature: DistrictFeature, variant: number, options: { night: boolean; finish: number; moving: boolean },
): void {
  const { night, finish, moving } = options
  const roof = districtRoof(feature, variant)
  drawRoofCell(ctx, feature, roof, night, finish)
  drawDistrictDetails(ctx, feature, roof, { night, finish, layer: moving ? 'ground' : 'complete' })
  if (night && feature === 'downtown-block') drawTowerNeon(ctx, variant, finish)
}
