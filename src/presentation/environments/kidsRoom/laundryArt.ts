import { TAU } from '@/domain/config'
import { raisedCutout } from '../raisedCutout'
import { fillArtEllipse, flatArtColor, reliefFill, softArtShadow } from '../zoneArtMaterials'

const SHADOW = { x: 6, y: 7, rx: 58, ry: 56 }
const CAST_SHADOW = .59
const WASHER_TOP = 'M -33 -41 H 21 Q 28 -41 28 -33 V 31 Q 28 38 21 38 H -33 Q -40 38 -40 31 V -33 Q -40 -41 -33 -41 Z'
const SHELL = { x: -6, y: 0, rx: 35, ry: 42 }
export const DRUM = { x: -6, y: 8, rx: 25, ry: 25 }
const DRUM_OPENING = { ...DRUM, rx: 20, ry: 20 }
const WASHER_BEVEL_OFFSET = 4
const GLASS_DEPTH = -1.5
const FAINT_EDGE = 'rgba(230,245,255,.48)'
const TRIM_LINE = .85
const LIFT = { shell: 4.4, hatch: 3, latch: 2.6, console: 2.3, knob: 2.7, bottle: 6.2, garment: 5 }
const HATCHES = {
  round: 'M -33 8 A 27 27 0 1 0 21 8 A 27 27 0 1 0 -33 8 Z',
  square: 'M -24 -19 H 12 Q 21 -19 21 -10 V 26 Q 21 34 12 34 H -24 Q -33 34 -33 26 V -10 Q -33 -19 -24 -19 Z',
  oval: 'M -34 8 C -34 -27 22 -27 22 8 S -34 43 -34 8 Z',
}
const DRUM_SWIRLS = [
  { path: 'M -23 4 Q -8 -8 6 0 L 9 11 Q -1 17 -9 12 Q -19 12 -23 4 Z', color: '#f5a05f' },
  { path: 'M -21 15 Q -17 3 -9 6 L 0 14 Q 6 20 14 17 Q 8 30 -8 26 Z', color: '#e76488' },
  { path: 'M -7 -3 Q 5 -12 11 -2 L 15 8 Q 11 13 4 10 L 0 5 L -8 4 Z', color: '#73ccad' },
]
const BUBBLES = [
  { x: -22, y: 1, rx: 1.4, ry: 1.4 }, { x: -18, y: -4, rx: 2, ry: 2 },
  { x: -12, y: -7, rx: 1.2, ry: 1.2 }, { x: 6, y: 10, rx: 2.9, ry: 2.9 },
  { x: 11, y: 13, rx: 1.4, ry: 1.4 }, { x: -13, y: 21, rx: 2.25, ry: 2.25 },
  { x: -8, y: 24, rx: 1.25, ry: 1.25 }, { x: -18, y: 15, rx: 1.3, ry: 1.3 },
  { x: 2, y: 1, rx: 1.6, ry: 1.6 }, { x: -11, y: 1, rx: 1.3, ry: 1.3 },
]
const GLASS_REFLECTION = 'M -23 4 Q -17 -10 -4 -9 Q -14 -5 -18 3 L -22 13 Z M -15 22 Q -4 29 5 21 Q 1 27 -7 27 Z'
const WATER_RIPPLES = 'M -17 5 Q -7 -6 5 0 M -12 14 Q 1 26 10 15 M -10 17 Q -1 23 5 20'
const HATCH_LATCH = 'M 15 1 Q 19 -1 21 2 L 20 13 Q 18 16 14 13 L 15 10 Q 17 7 15 5 Z'
const LATCH_SEAM = 'M 17 2 Q 19 2 19 4 L 18 11'
const LATCH_RELIEF = { x: 18, y: 7, rx: 4, ry: 8 }

interface WasherPlan {
  readonly enamel: string
  readonly hatch: keyof typeof HATCHES
  readonly number: string
  readonly bottle: string
  readonly basket: { x: number; y: number; scale: number }
}

const WHITE_WASHER: WasherPlan = {
  enamel: '#e7e8dd', hatch: 'round', number: '18:00', bottle: '#b079d6', basket: { x: 31, y: 27, scale: .35 },
}
const WASHER_PLANS: readonly WasherPlan[] = [
  WHITE_WASHER,
  { enamel: '#a4d1c7', hatch: 'square', number: '06:00', bottle: '#ef9866', basket: { x: 28, y: 23, scale: .43 } },
  { enamel: '#cbbbdc', hatch: 'oval', number: '27:00', bottle: '#82c1ce', basket: { x: 30, y: 20, scale: .38 } },
]

function paintDrum(ctx: CanvasRenderingContext2D, plan: WasherPlan, night: boolean): void {
  const hatch = new Path2D(HATCHES[plan.hatch])
  ctx.fillStyle = flatArtColor('#566873', night)
  raisedCutout(ctx, LIFT.hatch, night, () => ctx.fill(hatch))
  ctx.lineWidth = TRIM_LINE
  ctx.strokeStyle = FAINT_EDGE
  ctx.stroke(hatch)
  fillArtEllipse(ctx, DRUM, reliefFill(ctx, DRUM, { albedo: '#aec7cb', finish: 'stone' }, night, GLASS_DEPTH))
  fillArtEllipse(ctx, DRUM_OPENING, reliefFill(ctx, DRUM, { albedo: '#39748c', finish: 'skin' }, night, GLASS_DEPTH))
  for (const { path, color } of DRUM_SWIRLS) {
    ctx.fillStyle = reliefFill(ctx, DRUM_OPENING, { albedo: color, finish: 'cloth' }, night)
    ctx.fill(new Path2D(path))
  }
  ctx.strokeStyle = night ? '#6dabb9' : '#a3e1e3'
  ctx.stroke(new Path2D(WATER_RIPPLES))
  for (const bubble of BUBBLES) fillArtEllipse(ctx, bubble, night ? '#a5cbd1' : '#d6fff4')
  ctx.fillStyle = night ? 'rgba(153,228,240,.22)' : 'rgba(220,254,249,.43)'
  ctx.fill(new Path2D(GLASS_REFLECTION))
  paintHatchLatch(ctx, night)
}

function paintHatchLatch(ctx: CanvasRenderingContext2D, night: boolean): void {
  ctx.fillStyle = reliefFill(ctx, LATCH_RELIEF, { albedo: '#b8d7d3', finish: 'stone' }, night)
  raisedCutout(ctx, LIFT.latch, night, () => ctx.fill(new Path2D(HATCH_LATCH)))
  ctx.strokeStyle = FAINT_EDGE
  ctx.lineWidth = TRIM_LINE
  ctx.stroke(new Path2D(LATCH_SEAM))
}

const CONSOLE = { x: -35, y: -37, width: 57, height: 15, radius: 3 }
const DISPLAY = { x: -30, y: -34, width: 19, height: 9, radius: 2 }
const KNOB = { x: 13, y: -29.5, rx: 5.2, ry: 5.2 }
const BUTTONS = [{ x: -6, y: -30, rx: 2, ry: 2 }, { x: 0, y: -30, rx: 2, ry: 2 }]
const CONSOLE_GLOW = { x: -20, y: -28, rx: 17, ry: 14 }
const DISPLAY_LABEL = { x: -27, y: -28.4, font: 'bold 4px monospace' }
const KNOB_MARK = 'M 13 -33.5 V -30.7 M 9.5 -34.8 L 8 -36 M 17.5 -33.8 L 19 -35 M 18.9 -29.3 H 21'

function paintConsole(ctx: CanvasRenderingContext2D, number: string, night: boolean): void {
  ctx.beginPath()
  ctx.roundRect(CONSOLE.x, CONSOLE.y, CONSOLE.width, CONSOLE.height, CONSOLE.radius)
  ctx.fillStyle = reliefFill(ctx, SHELL, { albedo: '#5d6883', finish: 'matte' }, night)
  raisedCutout(ctx, LIFT.console, night, () => ctx.fill())
  if (night) {
    const glow = ctx.createRadialGradient(CONSOLE_GLOW.x, CONSOLE_GLOW.y, 0, CONSOLE_GLOW.x, CONSOLE_GLOW.y, CONSOLE_GLOW.rx)
    glow.addColorStop(0, 'rgba(108,254,216,.55)')
    glow.addColorStop(1, 'rgba(108,254,216,0)')
    fillArtEllipse(ctx, CONSOLE_GLOW, glow)
  }
  ctx.beginPath()
  ctx.roundRect(DISPLAY.x, DISPLAY.y, DISPLAY.width, DISPLAY.height, DISPLAY.radius)
  ctx.fillStyle = '#153637'
  ctx.fill()
  ctx.font = DISPLAY_LABEL.font
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = '#99f3c7'
  ctx.fillText(number, DISPLAY_LABEL.x, DISPLAY_LABEL.y)
  for (const button of BUTTONS) fillArtEllipse(ctx, button, '#a6d0a1')
  const knobColor = reliefFill(ctx, KNOB, { albedo: '#d2d7cf', finish: 'stone' }, night)
  raisedCutout(ctx, LIFT.knob, night, () => fillArtEllipse(ctx, KNOB, knobColor))
  ctx.strokeStyle = flatArtColor('#283641', night)
  ctx.lineWidth = TRIM_LINE
  ctx.stroke(new Path2D(KNOB_MARK))
}

const BOTTLE = { x: 37, y: -22, rx: 9, ry: 14 }
const BOTTLE_FORM = 'M 34 -36 H 40 L 41 -33 Q 47 -31 47 -26 V -12 Q 47 -8 42 -8 H 32 Q 28 -8 28 -12 V -25 Q 28 -29 31 -31 Z'
const BOTTLE_CAP = { x: 33, y: -38, width: 8, height: 5 }
const BOTTLE_LABEL = 'M 29 -22 Q 36 -25 46 -22 V -13 Q 37 -16 29 -13 Z'
const BOTTLE_LETTERING = { x: 32, y: -17, font: 'bold 3px sans-serif' }
const BOTTLE_SEAM = 'M 30 -27 Q 31 -31 35 -31 H 40 M 31 -12 Q 36 -10 42 -11'

function paintDetergent(ctx: CanvasRenderingContext2D, pigment: string, night: boolean): void {
  ctx.fillStyle = reliefFill(ctx, BOTTLE, { albedo: pigment, finish: 'skin' }, night)
  raisedCutout(ctx, LIFT.bottle, night, () => ctx.fill(new Path2D(BOTTLE_FORM)))
  ctx.fillStyle = flatArtColor('#e3eac8', night)
  ctx.fillRect(BOTTLE_CAP.x, BOTTLE_CAP.y, BOTTLE_CAP.width, BOTTLE_CAP.height)
  ctx.fill(new Path2D(BOTTLE_LABEL))
  ctx.fillStyle = flatArtColor('#395c65', night)
  ctx.font = BOTTLE_LETTERING.font
  ctx.fillText('SUDS', BOTTLE_LETTERING.x, BOTTLE_LETTERING.y)
  ctx.strokeStyle = FAINT_EDGE
  ctx.lineWidth = TRIM_LINE
  ctx.stroke(new Path2D(BOTTLE_SEAM))
}

const BASKET = { x: 0, y: 0, rx: 42, ry: 37 }
const BASKET_RIM = { ...BASKET, rx: 38, ry: 33 }
const BASKET_SHADOW = { x: 5, y: 7, rx: 51, ry: 48 }
const WEAVE = { spacing: 4, width: 3.4, first: -46, last: 46, excursion: 3, radialStep: 2, radialRows: 5 }
const BASKET_CLOTH = [
  { path: 'M -28 -11 Q -24 -27 -10 -22 L 2 -26 Q 17 -31 22 -14 L 16 -6 24 3 13 21 Q -1 31 -18 14 L -28 11 Z', color: '#bc737f',
    seams: 'M -24 -8 Q -9 -19 8 -10 L 13 -16 M -19 8 Q -10 18 6 20 M -11 -21 Q -13 -9 -5 -2' },
  { path: 'M -24 -5 Q -12 -12 -6 -1 L -2 9 13 6 Q 21 7 20 15 Q 16 28 4 29 L -14 28 Q -25 25 -26 13 Z', color: '#6d9eb3',
    seams: 'M -21 12 Q -13 18 -13 24 M -6 15 Q 4 22 17 14 M -16 -3 L -16 6' },
  { path: 'M 9 -18 L 16 -26 28 -17 24 -8 31 2 24 10 12 8 5 -3 Z', color: '#e2c46f',
    seams: 'M 13 -18 L 22 -13 M 11 -13 L 18 -8 M 8 -6 L 15 -2' },
]
const BASKET_HANDLES = 'M -34 -10 Q -44 -9 -44 0 Q -44 9 -34 10 M 34 -10 Q 44 -9 44 0 Q 44 9 34 10'

function paintWicker(ctx: CanvasRenderingContext2D, night: boolean): void {
  ctx.save()
  ctx.beginPath()
  ctx.ellipse(BASKET.x, BASKET.y, BASKET.rx, BASKET.ry, 0, 0, TAU)
  ctx.clip()
  ctx.fillStyle = reliefFill(ctx, BASKET, { albedo: '#d9a866', finish: 'cloth' }, night)
  ctx.fill()
  ctx.strokeStyle = flatArtColor('#896140', night)
  ctx.lineWidth = WEAVE.width
  for (let x = WEAVE.first; x <= WEAVE.last; x += WEAVE.spacing) {
    ctx.beginPath()
    ctx.moveTo(x, -BASKET.ry)
    ctx.quadraticCurveTo(x + WEAVE.excursion, 0, x, BASKET.ry)
    ctx.stroke()
  }
  ctx.lineWidth = TRIM_LINE
  ctx.strokeStyle = flatArtColor('#e6bc8f', night)
  for (let row = 0; row < WEAVE.radialRows; row += 1) {
    const inset = row * WEAVE.radialStep
    ctx.beginPath()
    ctx.ellipse(BASKET.x, BASKET.y, BASKET.rx - inset, BASKET.ry - inset, 0, 0, TAU)
    ctx.stroke()
  }
  ctx.restore()
  fillArtEllipse(ctx, BASKET_RIM, reliefFill(ctx, BASKET_RIM, { albedo: '#926237', finish: 'cloth' }, night, GLASS_DEPTH))
  ctx.strokeStyle = flatArtColor('#c4905a', night)
  ctx.lineWidth = WEAVE.width
  ctx.stroke(new Path2D(BASKET_HANDLES))
}

function paintBasket(ctx: CanvasRenderingContext2D, placement: WasherPlan['basket'], night: boolean): void {
  ctx.save()
  ctx.translate(placement.x, placement.y)
  ctx.scale(placement.scale, placement.scale)
  softArtShadow(ctx, BASKET_SHADOW, night, CAST_SHADOW)
  paintWicker(ctx, night)
  for (const garment of BASKET_CLOTH) {
    ctx.fillStyle = reliefFill(ctx, BASKET_RIM, { albedo: garment.color, finish: 'cloth' }, night)
    raisedCutout(ctx, LIFT.garment, night, () => ctx.fill(new Path2D(garment.path)))
    ctx.strokeStyle = night ? 'rgba(185,204,248,.38)' : 'rgba(255,230,180,.53)'
    ctx.lineWidth = TRIM_LINE
    ctx.stroke(new Path2D(garment.seams))
  }
  ctx.restore()
}

export const BASKET_VARIANT = 3
const LARGE_BASKET = { x: 0, y: 6, scale: 1 }
const BASKET_DETERGENT_OFFSET = { x: -5, y: -7 }
const BASKET_LIGHT = { x: -31, y: 24, rx: 16, ry: 14 }
const LIGHT_CLIP = 'M -36 20 L -33 18 -27 24 -30 28 Z'
const LIGHT_BAR = 'M -34 20 L -29 25'

function paintBasketLight(ctx: CanvasRenderingContext2D, night: boolean): void {
  if (night) {
    const { x, y, rx } = BASKET_LIGHT
    const glow = ctx.createRadialGradient(x, y, 0, x, y, rx)
    glow.addColorStop(0, 'rgba(255,204,131,.58)')
    glow.addColorStop(1, 'rgba(255,204,131,0)')
    fillArtEllipse(ctx, BASKET_LIGHT, glow)
  }
  ctx.fillStyle = flatArtColor('#986a58', night)
  ctx.fill(new Path2D(LIGHT_CLIP))
  ctx.strokeStyle = night ? '#ffe3a0' : '#ebc97d'
  ctx.lineWidth = TRIM_LINE
  ctx.stroke(new Path2D(LIGHT_BAR))
}

function paintWasher(ctx: CanvasRenderingContext2D, plan: WasherPlan, night: boolean, moving: boolean): void {
  const top = new Path2D(WASHER_TOP)
  ctx.save()
  ctx.translate(WASHER_BEVEL_OFFSET, WASHER_BEVEL_OFFSET)
  ctx.fillStyle = flatArtColor('#515b65', night)
  ctx.fill(top)
  ctx.restore()
  ctx.fillStyle = reliefFill(ctx, SHELL, { albedo: plan.enamel, finish: 'stone' }, night)
  raisedCutout(ctx, LIFT.shell, night, () => ctx.fill(top))
  ctx.strokeStyle = FAINT_EDGE
  ctx.lineWidth = TRIM_LINE
  ctx.stroke(top)
  if (!moving) {
    paintDrum(ctx, plan, night)
    paintConsole(ctx, plan.number, night)
  }
  paintDetergent(ctx, plan.bottle, night)
  paintBasket(ctx, plan.basket, night)
}

export function drawLaundry(ctx: CanvasRenderingContext2D, variant: number, night: boolean, moving = false): void {
  ctx.save()
  softArtShadow(ctx, SHADOW, night, CAST_SHADOW)
  if (variant === BASKET_VARIANT) {
    ctx.save()
    ctx.translate(BASKET_DETERGENT_OFFSET.x, BASKET_DETERGENT_OFFSET.y)
    paintDetergent(ctx, '#7ca4bb', night)
    ctx.restore()
    paintBasket(ctx, LARGE_BASKET, night)
    paintBasketLight(ctx, night)
  } else {
    paintWasher(ctx, WASHER_PLANS[variant] ?? WHITE_WASHER, night, moving)
  }
  ctx.restore()
}

export function drawWashTop(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  if (variant === BASKET_VARIANT) {
    paintBasket(ctx, LARGE_BASKET, night)
    paintBasketLight(ctx, night)
  } else {
    const plan = WASHER_PLANS[variant] ?? WHITE_WASHER
    paintDrum(ctx, plan, night)
    paintConsole(ctx, plan.number, night)
  }
}
