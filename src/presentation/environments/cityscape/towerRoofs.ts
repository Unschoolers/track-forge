import { drawGlassDome } from '../glassDome'
import { raisedCutout } from '../raisedCutout'
import { drawRoofLantern, type Lantern } from '../roofGlazing'

type Context = CanvasRenderingContext2D

// Leave the landing H, stepped pool, radio mast and hotel bridge unobstructed.
const SKYLIGHTS: readonly Lantern[][] = [
  [{ x: 65, y: 62, w: 62, h: 62, profile: 'M76 62H116L127 73V113L116 124H76L65 113V73Z', metal: 'brass' }],
  [],
  [{ x: 57, y: 25, w: 74, h: 15 }],
  [{ x: 44, y: 37, w: 38, h: 61 }, { x: 124, y: 120, w: 41, h: 31 }],
  [{ x: 58, y: 59, w: 76, h: 73, profile: 'M58 132L96 59L134 132Z', metal: 'brass' }],
  [{ x: 27, y: 59, w: 25, h: 71 }, { x: 137, y: 53, w: 26, h: 70 }],
  [],
  [{ x: 31, y: 54, w: 26, h: 70 }, { x: 133, y: 57, w: 27, h: 51 }],
]

// Broad terraces beneath the glass. Narrow changes in trim alone vanish at
// driving scale, so each setback exposes a strip of the floor below.
const TERRACES = [
  'M48 44H144V64H155V124H144V142H48V124H37V64H48Z',
  'M26 96A70 44 0 1 1 166 96A70 44 0 1 1 26 96Z',
  'M41 18H151V45H41Z',
  'M34 26H93V108H34Z M113 111H172V163H113Z',
  'M41 142L96 39L151 142Z',
  'M22 40H65V141H22Z M125 41H171V132H125Z',
  'M30 100L67 82L85 113L48 131Z',
  'M26 48H65V140H26Z M126 49H168V118H126Z',
]
const PARAPET = { rise: 16, base: 8, lip: 5, seam: 1.65 }
const ATRIUM = { cell: 1, x: 96, y: 96, radius: 44, material: 'zinc', stretch: 1.42 } as const
const POOL = { cell: 6, x: 57, y: 106, radius: 20, material: 'amber' } as const

export function drawTowerRoofs(ctx: Context, cell: number, night: boolean): void {
  const terrace = TERRACES[cell]
  const panes = SKYLIGHTS[cell]
  if (!terrace || !panes) throw new Error('Unknown tower roof')
  const path = new Path2D(terrace)
  ctx.save()
  ctx.lineJoin = 'round'
  ctx.strokeStyle = night ? '#10172a' : '#233644'
  ctx.fillStyle = night ? '#233249' : '#5c7175'
  ctx.lineWidth = PARAPET.base
  raisedCutout(ctx, PARAPET.rise, night, () => ctx.fill(path))
  ctx.stroke(path)
  ctx.strokeStyle = night ? '#516781' : '#b7b6a7'
  ctx.lineWidth = PARAPET.lip
  ctx.stroke(path)
  ctx.strokeStyle = night ? '#8eb6d6' : '#f4ecd4'
  ctx.lineWidth = PARAPET.seam
  ctx.stroke(path)
  if (cell === POOL.cell) drawGlassDome(ctx, POOL, night)
  if (cell === ATRIUM.cell) {
    ctx.translate(ATRIUM.x, ATRIUM.y)
    ctx.scale(ATRIUM.stretch, 1)
    drawGlassDome(ctx, { ...ATRIUM, x: 0, y: 0 }, night)
  }
  for (const bay of panes) drawRoofLantern(ctx, bay, night)
  ctx.restore()
}
