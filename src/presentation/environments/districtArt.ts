import { districtAccent, drawDistrictNeon, drawEntranceNeon } from './districtNeon'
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

export function drawTowerBase(ctx: Context, variant: number, night: boolean, finish: number): void {
  drawPlaza(ctx, 'downtown-block', variant, night, finish)
  dressFrontage(ctx, 'downtown-block', variant, night, finish)
  const color = night && districtAccent('downtown-block', variant, finish)
  if (color) drawEntranceNeon(ctx, color)
}

export function drawRoofCell(ctx: Context, feature: DistrictFeature, roof: ReturnType<typeof districtRoof>, night: boolean, finish: number): void {
  const { x, y, side, cell } = roof
  ctx.drawImage(mixDistrictCell(feature, cell, finish, night), x - side * HALF, y - side * HALF, side, side)
}

/** Preserve the straight-down projection, including circular tanks, at every heading. */
export function drawDistrict(ctx: Context, feature: DistrictFeature, variant: number, night: boolean, finish = 0): void {
  paintDistrict(ctx, feature, variant, { night, finish, layer: 'complete' })
}

export function paintDistrict(
  ctx: Context, feature: DistrictFeature, variant: number,
  options: { night: boolean; finish: number; layer: 'complete' | 'ground' },
): void {
  const { night, finish } = options
  const roof = drawPlaza(ctx, feature, variant, night, finish)
  drawRoofCell(ctx, feature, roof, night, finish)
  drawDistrictDetails(ctx, feature, roof, options)
  dressFrontage(ctx, feature, variant, night, finish)
  if (night) drawDistrictNeon(ctx, feature, variant, finish)
}
