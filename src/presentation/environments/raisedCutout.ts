import { projectSunShadow } from '@/phaser/rendering/lighting'

const ORIGIN = { x: 0, y: 0 }
const MOON_PROJECTION = .62

/** Cast the cutout's own alpha onto the layers beneath it. Canvas shadow
 * offsets are device pixels, independent of the transform and local turn.
 * Call in the stamp painter, before the completed tile goes to the GPU. */
export function raisedCutout(ctx: CanvasRenderingContext2D, height: number, night: boolean, paint: () => void): void {
  const { a, b } = ctx.getTransform()
  const scale = Math.hypot(a, b)
  const shadow = projectSunShadow(ORIGIN, height, scale * (night ? MOON_PROJECTION : 1))
  ctx.save()
  ctx.shadowColor = night ? '#02091bb3' : '#1019248c'
  ctx.shadowOffsetX = shadow.x
  ctx.shadowOffsetY = shadow.y
  paint()
  ctx.restore()
}
