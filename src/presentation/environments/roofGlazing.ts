import { raisedCutout } from './raisedCutout'

type Context = CanvasRenderingContext2D
export interface Lantern {
  x: number; y: number; w: number; h: number
  profile?: string
  metal?: 'brass' | 'steel'
}
const HALF = .5
const FRAME = { rise: 17, foundation: 9, rail: 5, lip: 2, seam: 1.7, pitch: 12 }
const REFLECTION = { sun: .23, flash: .39, dark: .42, edge: .85 }
const METAL = {
  brass: { day: '#f4bb55', night: '#ffad44', edge: '#fff4bb' },
  steel: { day: '#aab7b5', night: '#6d8d9f', edge: '#c7dfda' },
}

function reflectedSky(ctx: Context, { x, y, w, h }: Lantern, night: boolean): CanvasGradient {
  const panes = ctx.createLinearGradient(x, y, x + w, y + h * HALF)
  panes.addColorStop(0, night ? '#10183c' : '#28435a')
  panes.addColorStop(REFLECTION.sun, night ? '#1c5a87' : '#427e92')
  panes.addColorStop(REFLECTION.flash, night ? '#6daed4' : '#a8d2d3')
  panes.addColorStop(REFLECTION.dark, night ? '#173d65' : '#347080')
  panes.addColorStop(REFLECTION.edge, night ? '#206997' : '#254254')
  panes.addColorStop(1, night ? '#223359' : '#61939e')
  return panes
}

function sash(ctx: Context, { x, y, w, h }: Lantern, night: boolean): void {
  const { pitch, seam } = FRAME
  const vertical = w < h
  const run = vertical ? h : w
  const step = run / Math.ceil(run / pitch)
  ctx.beginPath()
  for (let p = step; p < run - 1; p += step) {
    ctx.moveTo(vertical ? x : x + p, vertical ? y + p : y)
    ctx.lineTo(vertical ? x + w : x + p, vertical ? y + p : y + h)
  }
  ctx.moveTo(vertical ? x + w * HALF : x, vertical ? y : y + h * HALF)
  ctx.lineTo(vertical ? x + w * HALF : x + w, vertical ? y + h : y + h * HALF)
  ctx.strokeStyle = night ? '#9de8ff70' : '#162530cc'
  ctx.lineWidth = seam
  ctx.stroke()
}

/** A projecting lantern with a dark reveal, metal flashing and divided panes.
 * Rectangles and custom roof plans share the same cell-space glazing. */
export function drawRoofLantern(ctx: Context, bay: Lantern, night: boolean): void {
  const { x, y, w, h, profile, metal = 'steel' } = bay
  const trim = METAL[metal]
  const path = new Path2D(profile)
  if (!profile) path.roundRect(x, y, w, h, FRAME.lip)
  ctx.save()
  ctx.lineJoin = 'round'
  ctx.fillStyle = '#142232'
  ctx.strokeStyle = ctx.fillStyle
  ctx.lineWidth = FRAME.foundation
  raisedCutout(ctx, FRAME.rise, night, () => ctx.fill(path))
  ctx.stroke(path)
  ctx.strokeStyle = night ? trim.night : trim.day
  ctx.lineWidth = FRAME.rail
  ctx.stroke(path)
  ctx.strokeStyle = trim.edge
  ctx.lineWidth = FRAME.lip
  ctx.stroke(path)
  ctx.clip(path)
  ctx.fillStyle = reflectedSky(ctx, bay, night)
  ctx.fillRect(x, y, w, h)
  ctx.fillStyle = '#0d182b69'
  ctx.fillRect(x, y + h * HALF, w, h * HALF)
  sash(ctx, bay, night)
  ctx.restore()
}
