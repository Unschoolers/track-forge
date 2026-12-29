import { drawContainer } from './cityscape/containers'
import { YARD } from './craneMotion'
import { drawUpperBoom } from './harborCrane'
import { createArtCanvas } from './meadowBitmapArt'

type Context = CanvasRenderingContext2D
const HALF = .5
const SHEET = 256
const STEEL = {
  day: { rim: '#222e36', steel: '#577077', paint: '#efaa2e', edge: '#ffdf84', rust: '#995427' },
  night: { rim: '#111932', steel: '#45637a', paint: '#cf862c', edge: '#ffdb7a', rust: '#80503a' },
}
const TRUSS = { end: 44, rail: 3, spacing: 8, rim: 2.6, member: 1.4, shine: .56, ties: 38 }
const LOCK = { pin: 12, hinge: 3.3, width: 2, led: 1.6, lip: .7 }
const BOX = { x: -YARD.width * HALF, y: -YARD.depth * HALF, width: YARD.width, height: YARD.depth, finish: 'vermilion' } as const
const STRIPE = { offset: 9, width: 2.2, y: -5, height: 10 }
const WINCH = { w: 16, h: 10, face: 14, drum: 9, depth: 6, pitch: 2, sheen: .85 }
const LIGHT = { size: 1, falloff: 5, glow: '#ffb636a0', fade: '#ffb63600' }

// Each piece has its own gutter and density. A single 256-square texture
// serves every orientation, paint finish and crane on the route.
export const CRANE_PARTS = {
  shadow: { x: 190, y: 42, w: 64, h: 26, scale: 2 },
  cargo: { x: 54, y: 42, w: 132, h: 52, scale: 4 },
  cables: { x: 160, y: 184, w: 92, h: 64, scale: 3 },
  beam: { x: 54, y: 2, w: 196, h: 36, scale: 2 },
  trolley: { x: 54, y: 184, w: 94, h: 68, scale: 4 },
  open: { x: 54, y: 98, w: 124, h: 38, scale: 4 },
  closed: { x: 54, y: 141, w: 124, h: 38, scale: 4 },
  boom: { x: 2, y: 2, w: 48, h: 244, scale: 2 },
}
export type CranePart = keyof typeof CRANE_PARTS
export const BOOM_CENTER = 49

function lamp(ctx: Context, x: number, y: number, color: string, night: boolean): void {
  const { size, falloff, glow, fade } = LIGHT
  if (night) {
    const spot = ctx.createRadialGradient(x, y, 0, x, y, falloff)
    spot.addColorStop(0, glow)
    spot.addColorStop(1, fade)
    ctx.fillStyle = spot
    ctx.fillRect(x - falloff, y - falloff, falloff + falloff, falloff + falloff)
  }
  ctx.fillStyle = color
  ctx.fillRect(x - size, y - size, size + size, size + size)
}

function beam(ctx: Context, night: boolean): void {
  const p = night ? STEEL.night : STEEL.day
  const { end, rail, spacing, rim, member, shine, ties } = TRUSS
  ctx.beginPath()
  for (let x = -end; x < end; x += spacing) {
    ctx.moveTo(x, -rail)
    ctx.lineTo(x + spacing * HALF, rail)
    ctx.lineTo(x + spacing, -rail)
  }
  for (const y of [-rail, rail]) {
    ctx.moveTo(-end, y)
    ctx.lineTo(end, y)
  }
  ctx.lineJoin = 'round'
  ctx.strokeStyle = p.rim
  ctx.lineWidth = rim
  ctx.stroke()
  ctx.strokeStyle = p.paint
  ctx.lineWidth = member
  ctx.stroke()
  ctx.strokeStyle = p.edge
  ctx.lineWidth = shine
  ctx.stroke()
  for (const x of [-ties, ties]) {
    ctx.fillStyle = p.steel
    ctx.fillRect(x - rail, -rail, rail + rail, rail + rail)
    lamp(ctx, x, 0, '#ff6342', night)
  }
}

function trolley(ctx: Context, night: boolean): void {
  const p = night ? STEEL.night : STEEL.day
  const { w, h, face, drum, depth, pitch, sheen } = WINCH
  ctx.fillStyle = p.rim
  ctx.fillRect(-w * HALF, -h * HALF, w, h)
  ctx.fillStyle = p.paint
  ctx.fillRect(-face * HALF, -h * HALF + 1, face, h - pitch)
  ctx.fillStyle = p.rim
  ctx.fillRect(-drum * HALF, -depth * HALF, drum, depth)
  ctx.fillStyle = p.edge
  for (let x = -drum * HALF + 1; x < drum * HALF; x += pitch) ctx.fillRect(x, -depth * HALF, sheen, depth - 1)
  for (const x of [-face * HALF, face * HALF]) lamp(ctx, x, pitch, '#fff8c7', night)
}

function spreader(ctx: Context, night: boolean, locked: boolean): void {
  const p = night ? STEEL.night : STEEL.day
  const { pin, width, hinge, lip, led } = LOCK
  const reach = locked ? pin : pin + width
  ctx.fillStyle = p.rim
  ctx.fillRect(-reach, -width, reach + reach, width + width)
  ctx.fillStyle = p.paint
  ctx.fillRect(-reach, -1, reach + reach, width)
  for (const x of [-reach, reach]) {
    ctx.fillStyle = p.rim
    ctx.fillRect(x - 1, -hinge, width, hinge + hinge)
    ctx.fillStyle = p.edge
    ctx.fillRect(x - lip, -hinge, lip, hinge + hinge)
    ctx.fillStyle = locked ? '#83ffbf' : '#ff682e'
    ctx.fillRect(x - led * HALF, -led * HALF, led, led)
  }
}

function cables(ctx: Context): void {
  const { pin, hinge, lip } = LOCK
  const length = CRANE_PARTS.cables.h / CRANE_PARTS.cables.scale
  ctx.beginPath()
  for (const sign of [-1, 1]) {
    ctx.moveTo(sign * hinge, -length * HALF)
    ctx.lineTo(sign * pin, length * HALF)
  }
  ctx.strokeStyle = '#17212b'
  ctx.lineWidth = lip + lip
  ctx.stroke()
  ctx.strokeStyle = '#c0c2ac'
  ctx.lineWidth = lip * HALF
  ctx.stroke()
}

function cargo(ctx: Context, night: boolean): void {
  drawContainer(ctx, BOX, night, false)
  const { offset, width, y, height } = STRIPE
  ctx.fillStyle = night ? '#dca66f' : '#f4deb2'
  for (const x of [-offset, offset]) ctx.fillRect(x - width * HALF, y, width, height)
}

export function craneAtlas(night: boolean): HTMLCanvasElement {
  const { canvas, context } = createArtCanvas(SHEET)
  function paint(part: CranePart, draw: () => void): void {
    const { x, y, w, h, scale } = CRANE_PARTS[part]
    context.save()
    context.setTransform(scale, 0, 0, scale, x + w * HALF, y + h * HALF)
    draw()
    context.restore()
  }
  paint('shadow', () => {
    context.fillStyle = night ? '#04091db8' : '#121b25a6'
    context.fillRect(BOX.x, BOX.y, BOX.width, BOX.height)
  })
  paint('cargo', () => cargo(context, night))
  paint('cables', () => cables(context))
  paint('open', () => spreader(context, night, false))
  paint('closed', () => spreader(context, night, true))
  paint('trolley', () => trolley(context, night))
  paint('beam', () => beam(context, night))
  paint('boom', () => {
    context.translate(0, -BOOM_CENTER)
    drawUpperBoom(context, night)
  })
  return canvas
}
