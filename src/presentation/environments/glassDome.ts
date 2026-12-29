import { TAU } from '@/domain/config'
import { raisedCutout } from './raisedCutout'

type Context = CanvasRenderingContext2D
export interface Dome { x: number; y: number; radius: number; material: keyof typeof GLASS }
const GLASS = {
  marine: { day: '#11617c', night: '#13436c', glint: '#82eef2', rim: '#db9b36' },
  ruby: { day: '#953649', night: '#822352', glint: '#ff9c98', rim: '#eaad4b' },
  amber: { day: '#b16b24', night: '#984521', glint: '#fff4a5', rim: '#ffc456' },
  zinc: { day: '#386478', night: '#224474', glint: '#9ac5e6', rim: '#98afb9' },
}
const CUPOLA = { base: 1, drum: .92, pane: .81, ring: .61, cap: .26, stud: .13, rib: .036, bead: .064, flutes: 16, height: .42 }
const SKY = { sun: .23, light: .4, dark: .77, edge: .92 }

function ring(ctx: Context, radius: number, fill: string | CanvasGradient): void {
  ctx.beginPath()
  ctx.ellipse(0, 0, radius, radius, 0, 0, TAU)
  ctx.fillStyle = fill
  ctx.fill()
}

/** Outer drum, leaded petals and raised brass finial. The striped diagonal
 * reflection continues through the whole dome instead of repeating per pane. */
export function drawGlassDome(ctx: Context, dome: Dome, night: boolean): void {
  const { x, y, radius, material } = dome
  const { base, drum, pane, ring: latitude, cap, stud, rib, bead, flutes, height } = CUPOLA
  const glass = GLASS[material]
  const tone = night ? glass.night : glass.day
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(radius, radius)
  raisedCutout(ctx, height, night, () => ring(ctx, base, '#29202c'))
  ring(ctx, drum, glass.rim)
  const reflection = ctx.createLinearGradient(-1, -1, 1, 1)
  reflection.addColorStop(0, '#192238')
  reflection.addColorStop(SKY.sun, tone)
  reflection.addColorStop(SKY.light, glass.glint)
  reflection.addColorStop(SKY.dark, tone)
  reflection.addColorStop(SKY.edge, '#100d27')
  ring(ctx, pane, reflection)
  ctx.beginPath()
  ctx.ellipse(0, 0, latitude, latitude, 0, 0, TAU)
  for (let i = 0; i < flutes; i++) {
    const theta = i * TAU / flutes
    ctx.moveTo(0, 0)
    ctx.lineTo(Math.cos(theta) * drum, Math.sin(theta) * drum)
  }
  ctx.lineWidth = rib
  ctx.strokeStyle = night ? glass.glint : '#fff2cfaa'
  ctx.stroke()
  ring(ctx, cap, '#29202c')
  ring(ctx, cap - rib, glass.rim)
  ring(ctx, stud, glass.glint)
  ring(ctx, bead, '#fff6d5')
  ctx.restore()
}
