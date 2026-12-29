import type { Vector2 } from '@/domain/model'
import { getSceneryBitmap, treeSpriteKind } from './sceneryBitmapArt'
import { softArtShadow } from './zoneArtMaterials'
import type { FrontageSpan } from './streetFrontages'

const PIT = { side: 11, half: 5.5, inset: 1, canopy: 20, radius: 10, shade: .48 }
const LAMP = { radius: 14, falloff: .32, half: 2, size: 4, lens: 2.6, edge: 1.3, core: 1 }
const LINE = { gate: 29, light: -18, tree: 12, post: 15 }
export type Fixture = 'rail' | 'light' | 'post' | 'tree' | 'lamp'

// Measure at the building row, not along the shorter inside of a bend.
export function streetFixture(span: FrontageSpan, dock: boolean): Fixture | undefined {
  const { start, end } = span
  const crosses = (mark: number) => start <= mark && mark < end
  if (crosses(LINE.light)) return dock ? 'light' : 'lamp'
  if (!dock) return crosses(LINE.tree) ? 'tree' : undefined
  if (Math.abs(start) > LINE.gate) return
  return Math.floor(start / LINE.post) === Math.floor(end / LINE.post) ? 'rail' : 'post'
}

function tree(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { half, side, inset, radius, shade, canopy } = PIT
  const sprite = getSceneryBitmap(treeSpriteKind('summer', 1), night)
  if (!sprite) throw new Error('Boulevard trees need the loaded scenery atlas')
  ctx.fillStyle = night ? '#738192' : '#d9d5bd'
  ctx.fillRect(-half, -half, side, side)
  ctx.fillStyle = night ? '#13252c' : '#443e30'
  ctx.fillRect(inset - half, inset - half, side - inset - inset, side - inset - inset)
  softArtShadow(ctx, { x: inset, y: inset + inset, rx: radius, ry: radius }, night, shade)
  ctx.drawImage(sprite, -radius, -radius, canopy, canopy)
}

function lamp(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { radius, falloff, half, size, lens, edge, core } = LAMP
  if (night) {
    const pool = ctx.createRadialGradient(0, 0, 0, 0, 0, radius)
    pool.addColorStop(0, '#e8ffffed')
    pool.addColorStop(falloff, '#8fe9ff89')
    pool.addColorStop(1, '#3ec6ff00')
    ctx.fillStyle = pool
    ctx.fillRect(-radius, -radius, radius + radius, radius + radius)
  }
  ctx.fillStyle = '#142536'
  ctx.fillRect(-half, -half, size, size)
  ctx.fillStyle = night ? '#bcf7ff' : '#9aa6ae'
  ctx.fillRect(-edge, -edge, lens, lens)
  ctx.fillStyle = night ? '#ffffff' : '#e8e0c6'
  ctx.fillRect(-core, -core, core + core, core)
}

export function boulevardFixture(ctx: CanvasRenderingContext2D, at: Vector2, kind: 'tree' | 'lamp', night: boolean): void {
  ctx.save()
  ctx.translate(at.x, at.y)
  if (kind === 'tree') tree(ctx, night)
  else lamp(ctx, night)
  ctx.restore()
}
