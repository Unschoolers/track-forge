import type { Vector2 } from '@/domain/model'
import { projectSunShadow } from '@/phaser/rendering/lighting'

const FENCE_HEIGHT = 2.3
const SHADOW = projectSunShadow({ x: 0, y: 0 }, FENCE_HEIGHT)
const RAIL = { width: 1.8, edge: .68, shadow: .76, braceStart: .32, braceEnd: .62 }
const POST = { half: 1.42, inset: 1.05, first: -.86, second: .24, stripe: .62 }
const LAMP = { radius: 12, innerFalloff: .26, half: 1.78, lens: 1.30, lensDepth: .83, core: .55, coreDepth: .38 }

const DAY = {
  shadow: '#222c31a3', steel: '#454f50', edge: '#a4a99e', mount: '#283135', guard: '#c5a04b', lens: '#c68c40', core: '#edd093',
}
const NIGHT = {
  shadow: '#081421b0', steel: '#293748', edge: '#74858e', mount: '#17212c', guard: '#9d7d3f', lens: '#ffc574', core: '#fff0bd',
}

export const DOCK_LENS = NIGHT.lens

function paintLampPool(ctx: CanvasRenderingContext2D, { x, y }: Vector2): void {
  const { radius, innerFalloff } = LAMP
  const glow = ctx.createRadialGradient(x, y, 0, x, y, radius)
  glow.addColorStop(0, '#ffbb6e80')
  glow.addColorStop(innerFalloff, '#ffae5452')
  glow.addColorStop(1, '#ffae5400')
  ctx.fillStyle = glow
  ctx.fillRect(x - radius, y - radius, radius + radius, radius + radius)
}

function paintShadow(ctx: CanvasRenderingContext2D, from: Vector2, to: Vector2, color: string): void {
  const dx = to.x - from.x, dy = to.y - from.y
  const { x, y } = SHADOW
  // The open mesh casts a narrow rail and brace onto the pavement.
  ctx.beginPath()
  ctx.moveTo(from.x, from.y)
  ctx.lineTo(from.x + x, from.y + y)
  ctx.lineTo(to.x + x, to.y + y)
  ctx.moveTo(from.x + dx * RAIL.braceStart, from.y + dy * RAIL.braceStart)
  ctx.lineTo(from.x + dx * RAIL.braceEnd + x, from.y + dy * RAIL.braceEnd + y)
  ctx.strokeStyle = color
  ctx.lineWidth = RAIL.shadow
  ctx.stroke()
}

function paintPost(ctx: CanvasRenderingContext2D, { x, y }: Vector2, palette: typeof DAY): void {
  const { half, inset, first, second, stripe } = POST
  ctx.fillStyle = palette.mount
  ctx.fillRect(x - half, y - half, half + half, half + half)
  ctx.fillStyle = palette.guard
  ctx.fillRect(x - inset, y + first, inset + inset, stripe)
  ctx.fillRect(x - inset, y + second, inset + inset, stripe)
}

function paintLamp(ctx: CanvasRenderingContext2D, { x, y }: Vector2, palette: typeof DAY): void {
  const { half, lens, lensDepth, core, coreDepth } = LAMP
  ctx.fillStyle = palette.mount
  ctx.fillRect(x - half, y - half, half + half, half + half)
  ctx.fillStyle = palette.lens
  ctx.fillRect(x - lens, y - lensDepth, lens + lens, lensDepth + lensDepth)
  ctx.fillStyle = palette.core
  ctx.fillRect(x - core, y - coreDepth, core + core, coreDepth + coreDepth)
}

/** One baked fence span. Any post or lamp belongs to its starting point. */
export function drawDockFence(ctx: CanvasRenderingContext2D, from: Vector2, to: Vector2,
  night: boolean, marker: 'post' | 'light' | 'rail'): void {
  const palette = night ? NIGHT : DAY
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  if (marker === 'light' && night) paintLampPool(ctx, from)
  paintShadow(ctx, from, to, palette.shadow)
  ctx.beginPath()
  ctx.moveTo(from.x, from.y)
  ctx.lineTo(to.x, to.y)
  ctx.strokeStyle = palette.steel
  ctx.lineWidth = RAIL.width
  ctx.stroke()
  ctx.strokeStyle = palette.edge
  ctx.lineWidth = RAIL.edge
  ctx.stroke()
  if (marker === 'post') paintPost(ctx, from, palette)
  if (marker === 'light') paintLamp(ctx, from, palette)
  ctx.restore()
}
