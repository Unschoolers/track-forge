import type { Vector2 } from '@/domain/geometry/vector2'

export function fillArtPolygon(
  ctx: CanvasRenderingContext2D, points: readonly Vector2[], paint: string | CanvasGradient,
): void {
  ctx.fillStyle = paint
  ctx.beginPath()
  for (const { x, y } of points) ctx.lineTo(x, y)
  ctx.closePath()
  ctx.fill()
}

export function strokeArtPath(ctx: CanvasRenderingContext2D, points: readonly Vector2[], color: string, width: number): void {
  ctx.lineWidth = width
  ctx.strokeStyle = color
  ctx.lineCap = 'round'
  ctx.beginPath()
  for (const { x, y } of points) ctx.lineTo(x, y)
  ctx.stroke()
}
