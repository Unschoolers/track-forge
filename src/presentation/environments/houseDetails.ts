import { districtRoof } from './districtSheet'

const DIAMETER = 2
const SIDES = [-1, 1]
const FENCE = { x: 46, rear: -34, front: 24, step: 9, rail: 1.4, post: 2.6 }
const PARK = { left: 18, right: 44, center: 31, top: -34, front: 28, curb: 1.2, joint: .65, slab: 12 }
const PORCH = { steps: 4, rise: 2.4, top: 22, half: 7, radius: 22, lip: .7, offset: 4, glow: .27 }
const SEDAN = { silver: '#cbd3cf', red: '#b84632', glass: '#243642', silverStyle: 3, top: -8, night: .68 }

// Paint the parked body, glazing and trim from the roof plan. Side details
// mirror across the center of the drive, independent of the road heading.
const BODY = [
  { x: -7, y: -15, w: 19, h: 38, color: '#131a23a0' },
  { x: -8, y: -16, w: 16, h: 32, color: '#162126' },
  { x: -7, y: -17, w: 14, h: 34 }, { x: -8, y: -14, w: 16, h: 28 },
  { x: -7, y: -10, w: 14, h: 21, color: SEDAN.glass },
  { x: -6, y: 6, w: 12, h: 4, color: '#6192a6' }, { x: -6, y: -9, w: 12, h: 2, color: '#6192a6' },
  { x: -5, y: -6, w: 10, h: 11 }, { x: -5, y: -6, w: 1, h: 11, color: '#ffffff68' },
  { x: -6, y: 12, w: 12, h: 1, color: '#ffffff68' },
]
const TRIM = [
  { x: 5, y: -17, w: 3, h: 2, color: '#ff6538' },
  { x: 5, y: 15, w: 3, h: 2, color: '#fff5cb' },
  { x: 9, y: 6, w: 2, h: 2, color: '#20282d' },
]

function parkedCar(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const body = variant === SEDAN.silverStyle ? SEDAN.silver : SEDAN.red
  ctx.save()
  ctx.translate(PARK.center, SEDAN.top)
  if (night) ctx.globalAlpha = SEDAN.night
  for (const { x, y, w, h, color } of BODY) {
    ctx.fillStyle = color ?? body
    ctx.fillRect(x, y, w, h)
  }
  for (const { x, y, w, h, color } of TRIM) {
    ctx.fillStyle = color
    for (const sign of SIDES) ctx.fillRect(sign * x - w / DIAMETER, y, w, h)
  }
  ctx.restore()
}

function drive(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const { left, right, front, top, joint, curb, slab } = PARK
  ctx.fillStyle = night ? '#394151' : '#aaa295'
  ctx.fillRect(left, top, right - left, front - top)
  ctx.fillStyle = night ? '#152135' : '#786e61'
  for (let y = top; y < front; y += slab) ctx.fillRect(left, y, right - left, joint)
  for (const x of [left, right]) ctx.fillRect(x, top, curb, front - top)
  parkedCar(ctx, variant, night)
}

export function houseGround(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const { x, rear, front, rail, post, step } = FENCE
  if (districtRoof('old-town-block', variant).drive) drive(ctx, variant, night)
  for (const sign of SIDES) {
    ctx.fillStyle = '#24191063'
    ctx.fillRect(sign * x, rear, post, front - rear)
    ctx.fillStyle = night ? '#746157' : '#d2b18a'
    ctx.fillRect(sign * x, rear, rail, front - rear)
    for (let y = rear; y < front; y += step) {
      ctx.fillStyle = night ? '#29202b' : '#664435'
      ctx.fillRect(sign * x - rail, y, post, post)
      ctx.fillStyle = night ? '#807467' : '#edcea1'
      ctx.fillRect(sign * x - rail, y, post, rail)
    }
  }
}

export function houseSteps(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const { steps, rise, top, half, radius, lip, offset } = PORCH
  const { x } = districtRoof('old-town-block', variant)
  for (let i = 0; i < steps; i++) {
    const span = half + i
    ctx.fillStyle = night ? '#71574c' : '#8c7661'
    ctx.fillRect(x - span, top + i * rise, span * DIAMETER, rise)
    ctx.fillStyle = night ? '#efaa66' : '#eee0c6'
    ctx.fillRect(x - span, top + i * rise, span * DIAMETER, rise - lip)
  }
  if (!night) return
  const halo = ctx.createRadialGradient(x, top, 0, x, top + offset, radius)
  halo.addColorStop(0, '#fff4c1')
  halo.addColorStop(PORCH.glow, '#ffaf4acc')
  halo.addColorStop(1, '#ff811000')
  ctx.fillStyle = halo
  ctx.fillRect(x - radius, top - radius + offset, radius * DIAMETER, radius * DIAMETER)
}
