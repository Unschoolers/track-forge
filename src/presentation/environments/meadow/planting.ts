import { getSceneryBitmap, type ScenerySpriteKind } from '../sceneryBitmapArt'
import { fillArtEllipse } from '../zoneArtMaterials'

type Context = CanvasRenderingContext2D
const HALF = .5
const DUSK = { point: 1.35, shoulder: .22, warm: '#ffe784a6', cool: '#eaff9482' }

/** Bake into the existing cutout. Only the original normal-lit sprites supply foliage. */
export function plant(ctx: Context, kind: ScenerySpriteKind, night: boolean, [x, y, size]: readonly [number, number, number]): void {
  const image = getSceneryBitmap(kind, night)
  if (!image) throw new Error('Missing Meadow planting')
  ctx.drawImage(image, x - size * HALF, y - size * HALF, size, size)
}

export function meadowLight(ctx: Context, x: number, y: number, radius: number, warm: boolean): void {
  const halo = ctx.createRadialGradient(x, y, 0, x, y, radius)
  halo.addColorStop(0, '#fffbc9')
  halo.addColorStop(DUSK.shoulder, warm ? DUSK.warm : DUSK.cool)
  halo.addColorStop(1, warm ? '#ff942400' : '#deff6f00')
  fillArtEllipse(ctx, { x, y, rx: radius, ry: radius }, halo)
  fillArtEllipse(ctx, { x, y, rx: DUSK.point, ry: DUSK.point }, '#fffed8')
}
