import { TAU } from '@/domain/config'
import { RESORTS } from './catalog'

type Context = CanvasRenderingContext2D
const LIGHTS = [
  { color: '#10eaff', trim: '#ffb534', line: 'M-26 26 C-70 -54 70 -54 26 26 M-22 21 Q0 34 22 21' },
  { color: '#ff2857', trim: '#ffb223', line: 'M-36 -3 A36 36 0 1 0 36 -3 A36 36 0 1 0 -36 -3 M-23 -3 A23 23 0 1 0 23 -3 A23 23 0 1 0 -23 -3' },
  { color: '#ffa423', trim: '#00caff', line: 'M-29 -36 H29 V-5 H-29 Z M-14 2 H14 V19 H-14 Z' },
  { color: '#a54aff', trim: '#ffcc46', line: 'M-33 -36 L33 30 V-36 L-33 30 V-36 H33 M-33 30 H33' },
  { color: '#00ffe5', trim: '#ff246e', line: 'M-36 -32 H36 V-9 H9 V27 H-9 V-9 H-36 Z' },
  { color: '#ff4263', trim: '#ffd54b', line: 'M-29 22 C-60 -53 60 -53 29 22 M-13 22 C-41 -28 41 -28 13 22' },
  { color: '#f533cc', trim: '#ffa92e', line: 'M-34 -19 L-12 -32 L0 -9 L-22 4 Z M-1 -7 L11 -31 L34 -19 L22 5 Z' },
  { color: '#278cff', trim: '#00ffec', line: 'M-33 -3 A33 33 0 1 0 33 -3 A33 33 0 1 0 -33 -3 M-20 -3 A20 20 0 1 0 20 -3 A20 20 0 1 0 -20 -3' },
] as const

function lighting(variant: number) {
  const light = LIGHTS[variant]
  if (!light) throw new Error('Unregistered resort lighting')
  return light
}

const GLOW_FALLOFF = { shoulder: .36, shoulderAlpha: '75', edgeAlpha: '00' }

/** Shared radial light pools are composited only while building an atlas cell. */
export function glow(ctx: Context, x: number, y: number, radius: number, color: string): void {
  const light = ctx.createRadialGradient(x, y, 0, x, y, radius)
  light.addColorStop(0, color)
  light.addColorStop(GLOW_FALLOFF.shoulder, `${color}${GLOW_FALLOFF.shoulderAlpha}`)
  light.addColorStop(1, `${color}${GLOW_FALLOFF.edgeAlpha}`)
  ctx.fillStyle = light
  ctx.fillRect(x - radius, y - radius, radius + radius, radius + radius)
}

function lightTube(ctx: Context, path: Path2D, color: string): void {
  ctx.save()
  ctx.lineJoin = ctx.lineCap = 'round'
  ctx.strokeStyle = color
  ctx.shadowColor = color
  ctx.shadowBlur = 8
  ctx.lineWidth = 1.7
  ctx.stroke(path)
  ctx.lineWidth = .63
  ctx.strokeStyle = '#fffbe8'
  ctx.shadowBlur = 3
  ctx.stroke(path)
  ctx.restore()
}

const PLAZA = { half: 49, width: 98, step: 8, edge: 44, cornerRadius: 2 }
const PLAZA_LAMPS = { side: { y: 35, radius: 28 }, entry: { y: 44, radius: 29 } }
const PLAZA_WASH = [
  { x: -28, y: -21, radius: 40, channel: 'color' },
  { x: 29, y: -17, radius: 40, channel: 'trim' },
  { x: 0, y: 33, radius: 41, channel: 'color' },
] as const

export function resortPlaza(ctx: Context, variant: number, night: boolean): void {
  const lights = lighting(variant)
  const { color, trim } = lights
  const { half, width, edge, step, cornerRadius } = PLAZA
  ctx.save()
  if (night) {
    const { side, entry } = PLAZA_LAMPS
    for (const x of [-edge, edge]) glow(ctx, x, side.y, side.radius, color)
    glow(ctx, 0, entry.y, entry.radius, trim)
  }
  ctx.beginPath()
  ctx.roundRect(-half, -half, width, width, cornerRadius)
  ctx.fillStyle = night ? '#142039' : '#c5ae90'
  ctx.fill()
  ctx.clip()
  ctx.strokeStyle = night ? '#364058' : '#e0c9a4'
  ctx.lineWidth = .5
  ctx.beginPath()
  for (let i = -width; i <= width; i += step) {
    ctx.moveTo(i - half, -half)
    ctx.lineTo(i + half, half)
    ctx.moveTo(i + half, -half)
    ctx.lineTo(i - half, half)
  }
  ctx.stroke()
  ctx.strokeStyle = night ? trim : '#7c6042'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.roundRect(-edge, -edge, edge + edge, edge + edge, cornerRadius)
  ctx.stroke()
  if (night) {
    ctx.globalCompositeOperation = 'screen'
    for (const { x, y, radius, channel } of PLAZA_WASH) glow(ctx, x, y, radius, lights[channel])
  }
  ctx.restore()
}

const DICE = [{ x: -17, y: -15, angle: -.51 }, { x: 16, y: -12.5, angle: .47 }]
const SNAKE_EYES = { index: 6, side: 25, half: 12.5, radius: 4, rim: 1.3, pip: 3.6, halo: 10 }
function snakeEyes(ctx: Context, night: boolean): void {
  const { side, half, radius, rim, pip, halo } = SNAKE_EYES
  for (const die of DICE) {
    ctx.save()
    ctx.translate(die.x, die.y)
    ctx.rotate(die.angle)
    const pearl = ctx.createLinearGradient(-half, -half, half, half)
    pearl.addColorStop(0, night ? '#f2ccd8' : '#fffdf3')
    pearl.addColorStop(1, night ? '#915484' : '#dfbe83')
    ctx.fillStyle = pearl
    ctx.strokeStyle = '#d19c50'
    ctx.lineWidth = rim
    ctx.beginPath()
    ctx.roundRect(-half, -half, side, side, radius)
    ctx.fill()
    ctx.stroke()
    if (night) glow(ctx, 0, 0, halo, '#ee0376')
    ctx.fillStyle = '#570f3a'
    ctx.beginPath()
    ctx.arc(0, 0, pip, 0, TAU)
    ctx.fill()
    ctx.fillStyle = '#ffe2c1'
    ctx.beginPath()
    ctx.arc(-1, -1, 1, 0, TAU)
    ctx.fill()
    ctx.restore()
  }
}

const MARQUEE = { x: -36, y: 29, width: 72, height: 13, cornerRadius: 4, titleY: 36, maxTitleWidth: 66 }

function marquee(ctx: Context, variant: number, night: boolean): void {
  const { color } = lighting(variant)
  const title = RESORTS[variant]
  if (!title) throw new Error('Missing resort name')
  const { x, y, width, height, cornerRadius, titleY, maxTitleWidth } = MARQUEE
  ctx.save()
  ctx.fillStyle = night ? '#100f22' : '#3a2135'
  ctx.strokeStyle = night ? color : '#daa249'
  ctx.lineWidth = 1.6
  ctx.beginPath()
  ctx.roundRect(x, y, width, height, cornerRadius)
  ctx.fill()
  ctx.stroke()
  ctx.font = '900 8px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#fff4c2'
  if (night) {
    ctx.shadowColor = color
    ctx.shadowBlur = 4
  }
  ctx.fillText(title.toUpperCase(), 0, titleY, maxTitleWidth)
  ctx.restore()
}

export function resortIllumination(ctx: Context, variant: number, night: boolean): void {
  if (variant === SNAKE_EYES.index) snakeEyes(ctx, night)
  if (night) {
    const { color, line } = lighting(variant)
    lightTube(ctx, new Path2D(line), color)
    drawMarqueeBulbs(ctx, variant, 0)
  }
  marquee(ctx, variant, night)
}

const BULBS = { count: 16, start: -37.5, step: 5, y: 45, period: 4, glowRadius: 4 }
const WHEEL = { variant: 1, slots: 24, radius: 29, center: -3 }
const FOUNTAIN = { variant: 0, y: 12, jets: 8, radius: 6 }
function lightDot(ctx: Context, x: number, y: number, color: string): void {
  glow(ctx, x, y, BULBS.glowRadius, color)
  ctx.fillStyle = '#ffffe2'
  ctx.beginPath()
  ctx.arc(x, y, 1, 0, TAU)
  ctx.fill()
}

/** Transparent chase lights, fountain jets and roulette glints share the fan clock. */
export function drawMarqueeBulbs(ctx: Context, variant: number, frame: number): void {
  const { color, trim } = lighting(variant)
  for (let i = frame; i < BULBS.count; i += BULBS.period) {
    lightDot(ctx, BULBS.start + i * BULBS.step, BULBS.y, trim)
    lightDot(ctx, -BULBS.y, BULBS.start + i * BULBS.step, color)
    lightDot(ctx, BULBS.y, BULBS.start + i * BULBS.step, color)
  }
  if (variant === WHEEL.variant) {
    for (let slot = frame; slot < WHEEL.slots; slot += BULBS.period) {
      const angle = slot * TAU / WHEEL.slots
      lightDot(ctx, Math.cos(angle) * WHEEL.radius, WHEEL.center + Math.sin(angle) * WHEEL.radius, trim)
    }
  } else if (variant === FOUNTAIN.variant) {
    for (let jet = 0; jet < FOUNTAIN.jets; jet++) {
      const angle = (jet + frame / BULBS.period) * TAU / FOUNTAIN.jets
      const r = FOUNTAIN.radius + Math.sin(frame * TAU / BULBS.period)
      lightDot(ctx, Math.cos(angle) * r, FOUNTAIN.y + Math.sin(angle) * r, color)
    }
  }
}
