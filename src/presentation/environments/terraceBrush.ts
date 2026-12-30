export const TERRACE_SHEET = {
  width: 336, height: 144, shade: 330, range: 5, inset: 8, period: 320, strip: 44, bank: 2, outcrop: 50,
  details: 98, step: 46, size: 44, last: 6, density: 3,
}
export interface TerraceBrush {
  ctx: CanvasRenderingContext2D
  night: boolean
  random(): number
}

type Context = CanvasRenderingContext2D
const FEATHER = { core: .18, skirt: .48 }
const SHADOW = { top: .26, base: .68 }

// Edge illustrations run from the high lip down to the foot of the slope.
// The last row holds seven independent, centred 44-unit cutouts.
export function shape(ctx: Context, outline: string, paint: string | CanvasGradient): void {
  ctx.fillStyle = paint
  ctx.fill(new Path2D(outline))
}

export function ink(ctx: Context, outline: string, color: string, weight = 1): void {
  ctx.strokeStyle = color
  ctx.lineWidth = weight
  ctx.stroke(new Path2D(outline))
}

export function enamel(ctx: Context, top: number, bottom: number, ...colors: string[]): CanvasGradient {
  const wash = ctx.createLinearGradient(0, top, 0, bottom)
  colors.forEach((color, i) => { wash.addColorStop(i / (colors.length - 1), color) })
  return wash
}

export function disc(ctx: Context, radius: number, color: string | CanvasGradient): void {
  ctx.beginPath()
  ctx.arc(0, 0, radius, 0, Math.PI + Math.PI)
  ctx.fillStyle = color
  ctx.fill()
}

export function halo(ctx: Context, color: string, radius: number): void {
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, radius)
  glow.addColorStop(0, color)
  glow.addColorStop(FEATHER.core, `${color}b8`)
  glow.addColorStop(FEATHER.skirt, `${color}52`)
  glow.addColorStop(1, `${color}00`)
  disc(ctx, radius, glow)
}

export function bankShadow(ctx: Context): void {
  const { strip, period } = TERRACE_SHEET
  const shade = ctx.createLinearGradient(0, 0, 0, strip)
  shade.addColorStop(0, '#10111a00')
  shade.addColorStop(SHADOW.top, '#0e1321ab')
  shade.addColorStop(SHADOW.base, '#090d1bdd')
  shade.addColorStop(1, '#080f2200')
  ctx.fillStyle = shade
  ctx.fillRect(0, 0, period, strip)
}
