import { SCENERY_VARIANTS } from '@/domain/track/sceneryTransform'
import { raisedCutout } from '../raisedCutout'
import { bedroomZoneBitmap } from '../sceneryBitmapArt'
import { fillArtEllipse, flatArtColor, reliefFill, softArtShadow } from '../zoneArtMaterials'
import { PLUSH_FINISHES } from './plushPaint'

export { drawBrickCity } from './brickArt'
export { drawStation } from './stationArt'

interface Tier {
  readonly y: number
  readonly seats: number
  readonly spacing: number
  readonly aisle?: number
}

interface Canopy {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

interface Grandstand {
  readonly tiers: readonly Tier[]
  readonly canopies: readonly Canopy[]
  readonly colors: readonly [string, string]
  readonly bench: string
  readonly flag: string
  readonly boardX: number
  readonly score: string
  readonly offset: number
}

const GRANDSTANDS = [
  {
    tiers: [{ y: -12, seats: 6, spacing: 13.6 }, { y: 5, seats: 5, spacing: 15.5 }, { y: 22, seats: 5, spacing: 16 }],
    canopies: [{ x: -42, y: -36, w: 84, h: 17 }], colors: ['#ba4847', '#fff0ce'], bench: '#c6625d', flag: '#f5cb6d',
    boardX: 0, score: '08', offset: 0,
  },
  {
    tiers: [{ y: -10, seats: 6, spacing: 12, aisle: 6 }, { y: 10, seats: 6, spacing: 12, aisle: 6 }],
    canopies: [{ x: -42, y: -35, w: 84, h: 18 }], colors: ['#3393a5', '#e8e5c9'], bench: '#4f99a8', flag: '#ffb471',
    boardX: -26, score: '16', offset: 5,
  },
  {
    tiers: [{ y: -13, seats: 6, spacing: 13, aisle: 3 }, { y: 4, seats: 4, spacing: 16, aisle: 20 }, { y: 21, seats: 5, spacing: 15.5 }],
    canopies: [{ x: -42, y: -34, w: 37, h: 14 }, { x: 5, y: -34, w: 37, h: 14 }], colors: ['#8766ac', '#dfceed'], bench: '#9a7cae', flag: '#ffbc61',
    boardX: 0, score: '24', offset: 9,
  },
  {
    tiers: [{ y: -7, seats: 5, spacing: 16.5 }, { y: 14, seats: 6, spacing: 13, aisle: 3 }],
    canopies: [{ x: -42, y: -35, w: 49, h: 19 }, { x: 9, y: -32, w: 33, h: 13 }], colors: ['#d0903f', '#fff0c8'], bench: '#bd915f', flag: '#ef7064',
    boardX: 17, score: '32', offset: 14,
  },
] as const satisfies readonly Grandstand[]

const HALF = .5
const PLATFORM = { x: -43, y: -37, w: 86, h: 76, face: 3.5, shadow: { x: 4, y: 8, rx: 55, ry: 51 }, alpha: .46 }
const TIER = { x: -40, w: 80, floor: 16, rise: 3.2, bench: 7.3, seam: .8, seat: 1.6 }
const LIFT = { tier: 2.9, canopy: 10.1, plush: 3.4, flag: 3.2, scoreboard: 4.7 }
const STAIRS = { left: -42, right: 37, y: -15, h: 49, w: 5, stride: 4, tread: 1.25 }
const FRONT_RAIL = { x: -37, y: 31, w: 74, h: 1.7, post: 2.1, pitch: 8.25 }

function drawFoundation(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { x, y, w, h, face, shadow, alpha } = PLATFORM
  softArtShadow(ctx, shadow, night, alpha)
  ctx.fillStyle = flatArtColor('#503d3e', night)
  ctx.fillRect(x, y + face, w + face, h)
  const stage = { x: 0, y: 0, rx: w * HALF, ry: h * HALF }
  ctx.fillStyle = reliefFill(ctx, stage, { albedo: '#9e7558', finish: 'matte' }, night)
  ctx.fillRect(x, y, w, h)
}

function seatX(tier: Tier, index: number): number {
  const seat = index - (tier.seats - 1) * HALF
  return seat * tier.spacing + Math.sign(seat) * (tier.aisle ?? 0) * HALF
}

function drawTier(ctx: CanvasRenderingContext2D, tier: Tier, color: string, night: boolean): void {
  const { x, w, floor, rise, bench, seam, seat } = TIER
  const y = tier.y - floor * HALF
  ctx.fillStyle = flatArtColor('#5b4741', night)
  ctx.fillRect(x, y + rise, w, floor)
  ctx.fillStyle = flatArtColor('#c7a77d', night)
  raisedCutout(ctx, LIFT.tier, night, () => ctx.fillRect(x, y, w, floor))
  const cushion = { x: 0, y: y + bench * HALF, rx: w * HALF, ry: bench * HALF }
  ctx.fillStyle = reliefFill(ctx, cushion, { albedo: color, finish: 'cloth' }, night)
  ctx.fillRect(x, y, w, bench)
  ctx.fillStyle = flatArtColor('#f3d39d', night)
  ctx.fillRect(x, y + floor, w, seam)
  ctx.fillStyle = flatArtColor('#775f54', night)
  for (let index = 0; index < tier.seats; index++) ctx.fillRect(seatX(tier, index) - seat * HALF, y + bench, seat, floor - bench)
}

function drawStairs(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { y, h, w, stride, tread } = STAIRS
  for (const x of [STAIRS.left, STAIRS.right]) {
    ctx.fillStyle = flatArtColor('#765f54', night)
    ctx.fillRect(x, y, w, h)
    ctx.fillStyle = flatArtColor('#dcc194', night)
    for (let step = y; step < y + h; step += stride) ctx.fillRect(x, step, w, tread)
  }
}

export function drawFrontRail(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { x, y, w, h, post, pitch } = FRONT_RAIL
  ctx.fillStyle = flatArtColor('#702f2d', night)
  ctx.fillRect(x, y + post, w, h)
  ctx.fillStyle = flatArtColor('#ead2a1', night)
  ctx.fillRect(x, y, w, h)
  for (let position = x; position + post < x + w; position += pitch) ctx.fillRect(position, y, post, post + post)
}

const SEAT_TOY = { size: 21.5, tall: 1.07, front: 1.9, shift: 5, course: .075 }

function drawSeatedPlush(ctx: CanvasRenderingContext2D, tier: Tier, offset: number, night: boolean): void {
  for (let index = 0; index < tier.seats; index++) {
    const x = seatX(tier, index)
    const plush = SCENERY_VARIANTS[(index + offset) % SCENERY_VARIANTS.length] ?? SCENERY_VARIANTS[0]
    const finish = (index + index + offset) % PLUSH_FINISHES
    const art = bedroomZoneBitmap('kids-teddy', plush, night, finish)
    const width = SEAT_TOY.size
    const height = width * SEAT_TOY.tall
    ctx.save()
    ctx.translate(x, tier.y + SEAT_TOY.front)
    ctx.rotate((index % SEAT_TOY.shift - SEAT_TOY.shift * HALF) * SEAT_TOY.course)
    raisedCutout(ctx, LIFT.plush, night, () => ctx.drawImage(art, -width * HALF, -height * HALF, width, height))
    ctx.restore()
  }
}

const STRIPES = { pitch: 7, backHem: .85, frontHem: 2.4, scallop: 1.9, bar: 2.3, fade: .62 }

function canopySilhouette({ x, y, w, h }: Canopy): Path2D {
  const edge = new Path2D()
  const front = y + h
  edge.moveTo(x, y)
  edge.lineTo(x, front)
  for (let start = x; start < x + w; start += STRIPES.pitch) {
    const end = Math.min(start + STRIPES.pitch, x + w)
    edge.quadraticCurveTo((start + end) * HALF, front + STRIPES.scallop + STRIPES.scallop, end, front)
  }
  edge.lineTo(x + w, y)
  edge.closePath()
  return edge
}

function drawCanopy(ctx: CanvasRenderingContext2D, canopy: Canopy, colors: Grandstand['colors'], night: boolean): void {
  const { x, y, w, h } = canopy
  const { pitch, backHem, frontHem, scallop, bar, fade } = STRIPES
  const edge = canopySilhouette(canopy)
  ctx.fillStyle = flatArtColor(colors[0], night)
  raisedCutout(ctx, LIFT.canopy, night, () => ctx.fill(edge))
  ctx.save()
  ctx.clip(edge)
  let color = colors[0]
  for (let rib = x; rib < x + w; rib += pitch) {
    const width = Math.min(pitch, x + w - rib)
    const middle = { x: rib + width * HALF, y: y + h * HALF, rx: width * HALF, ry: h * HALF }
    ctx.fillStyle = reliefFill(ctx, middle, { albedo: color, finish: 'cloth' }, night)
    ctx.fillRect(rib, y, width, h + scallop)
    color = color === colors[0] ? colors[1] : colors[0]
  }
  ctx.fillStyle = night ? '#191e395e' : '#743d3b48'
  ctx.fillRect(x, y + h - bar, w, bar + scallop)
  ctx.translate(0, -frontHem)
  ctx.lineWidth = frontHem
  ctx.strokeStyle = flatArtColor('#efc993', night)
  ctx.stroke(edge)
  ctx.restore()
  ctx.save()
  ctx.globalAlpha *= fade
  ctx.fillStyle = flatArtColor(colors[1], night)
  ctx.fillRect(x, y, w, backHem)
  ctx.restore()
}

const FLAGS = { left: -40, right: 37, y: -40, tail: 7, height: 5, twist: 2, cap: 1.4, staff: .9 }

function drawPennant(ctx: CanvasRenderingContext2D, x: number, color: string, night: boolean): void {
  const { y, height, tail, twist, cap, staff } = FLAGS
  const inward = -Math.sign(x)
  ctx.fillStyle = flatArtColor('#e5cda5', night)
  ctx.fillRect(x, y - twist, staff, height + tail)
  const flag = { x: x + tail * inward * HALF, y: y + height * HALF, rx: tail * HALF, ry: height * HALF }
  ctx.fillStyle = reliefFill(ctx, flag, { albedo: color, finish: 'cloth' }, night)
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(x + tail * inward, y + twist)
  ctx.lineTo(x + (tail + twist) * inward, y + height + twist)
  ctx.lineTo(x, y + height)
  ctx.closePath()
  raisedCutout(ctx, LIFT.flag, night, () => ctx.fill())
  fillArtEllipse(ctx, { x, y: y - twist, rx: cap, ry: cap }, flatArtColor('#e9c988', night))
}

const BOARD = { y: -43, w: 22, h: 9.5, rim: 1.35, offset: 5.5, font: 'bold 6px monospace', glow: 8 }

function drawScoreboard(ctx: CanvasRenderingContext2D, stand: Grandstand, night: boolean): void {
  const x = stand.boardX
  const { y, w, h, offset, rim, font, glow } = BOARD
  const pad = w * HALF
  ctx.fillStyle = flatArtColor('#865b47', night)
  raisedCutout(ctx, LIFT.scoreboard, night, () => ctx.fillRect(x - pad, y, w, h))
  ctx.fillStyle = flatArtColor('#333845', night)
  ctx.fillRect(x - pad + rim, y + rim, w - rim - rim, h - rim - rim)
  ctx.fillStyle = night ? '#fff09f' : '#ffc77f'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = font
  ctx.fillText(stand.score, x, y + h * HALF)
  const lampY = y + offset
  for (const lampX of [x - pad, x + pad]) {
    if (night) {
      const light = ctx.createRadialGradient(lampX, lampY, rim, lampX, lampY, glow)
      light.addColorStop(0, 'rgba(255,187,99,.56)')
      light.addColorStop(1, 'rgba(255,175,72,0)')
      fillArtEllipse(ctx, { x: lampX, y: lampY, rx: glow, ry: glow }, light)
    }
    fillArtEllipse(ctx, { x: lampX, y: lampY, rx: rim, ry: rim }, night ? '#ffdc93' : '#e6ba72')
  }
}

export function drawGrandstand(ctx: CanvasRenderingContext2D, variant: number, night: boolean, moving = false): void {
  const stand = GRANDSTANDS[variant] ?? GRANDSTANDS[0]
  ctx.save()
  drawFoundation(ctx, night)
  for (const tier of stand.tiers) drawTier(ctx, tier, stand.bench, night)
  drawStairs(ctx, night)
  if (!moving) {
    for (const [index, tier] of stand.tiers.entries()) drawSeatedPlush(ctx, tier, stand.offset + index, night)
    drawFrontRail(ctx, night)
    drawStandRoof(ctx, variant, night)
  }
  ctx.restore()
}

export function drawStandRoof(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const stand = GRANDSTANDS[variant] ?? GRANDSTANDS[0]
  for (const canopy of stand.canopies) drawCanopy(ctx, canopy, stand.colors, night)
  drawPennant(ctx, FLAGS.left, stand.flag, night)
  drawPennant(ctx, FLAGS.right, stand.flag, night)
  drawScoreboard(ctx, stand, night)
}

export function rows(variant: number) {
  const stand = GRANDSTANDS[variant] ?? GRANDSTANDS[0]
  return stand.tiers.map((tier, index) => ({
    y: tier.y, paint: (ctx: CanvasRenderingContext2D, night: boolean) => drawSeatedPlush(ctx, tier, stand.offset + index, night),
  }))
}
