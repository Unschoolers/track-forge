import { WORLD_LIGHTING } from '@/phaser/rendering/lighting'
import { drawCityPlanter } from './zoneArtCity'
import type { ZoneItem } from './zonePlacement'

const HALF = .5
const PLAN = {
  'old-town-block': { width: 76, depth: 46, cast: 25, base: '#837e65', dark: '#263841' },
  'downtown-block': { width: 61, depth: 54, cast: 42, base: '#7c8487', dark: '#1d2b3a' },
  'freight-block': { width: 72, depth: 53, cast: 28, base: '#5e6261', dark: '#182432' },
}
const LOT = { unit: 100, left: -52, width: 104, back: -42, height: 84, opacity: .82, margin: 4, seam: .75 }
const WALK = { left: -56, width: 112, top: 30, depth: 18, joint: 8, curb: 2, gutter: 3, entrance: 13 }
const YARD = { first: -43, last: 43, bay: 12, top: 32, length: 10, stripe: 1.3, buffer: 4 }
const TOPIARY = { x: 39, y: 33, scale: .18 }
const PORCH = { radius: 27, center: 34, warm: 'rgba(255,168,67,.6)', fade: 'rgba(255,145,53,0)' }
type Mass = (typeof PLAN)[keyof typeof PLAN]

function footway(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { left, width, top, depth, joint, curb, gutter, entrance } = WALK
  ctx.fillStyle = night ? '#495260' : '#b9b3a4'
  ctx.fillRect(left, top, width, depth)
  ctx.fillRect(-entrance * HALF, top - entrance, entrance, entrance)
  ctx.fillStyle = night ? '#28343f' : '#908f85'
  for (let x = left; x < left + width; x += joint) ctx.fillRect(x, top, LOT.seam, depth)
  ctx.fillRect(left, top + depth * HALF, width, LOT.seam)
  ctx.fillStyle = night ? '#1a2430' : '#656969'
  ctx.fillRect(left, top + depth, width, gutter)
  ctx.fillStyle = night ? '#697482' : '#e0d8bd'
  ctx.fillRect(left, top + depth - curb, width, curb)
}

function yard(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { first, last, bay, top, length, stripe, buffer } = YARD
  ctx.fillStyle = night ? '#a5864e' : '#dfb75e'
  for (let x = first; x < last; x += bay) ctx.fillRect(x, top, stripe, length)
  ctx.fillRect(first, top, last - first, stripe)
  ctx.fillStyle = night ? '#19212b' : '#454844'
  ctx.fillRect(first, top + length, last - first, buffer)
}

function spill(ctx: CanvasRenderingContext2D): void {
  const { radius, center, warm, fade } = PORCH
  const gradient = ctx.createRadialGradient(0, center, 0, 0, center, radius)
  gradient.addColorStop(0, warm)
  gradient.addColorStop(1, fade)
  ctx.fillStyle = gradient
  ctx.fillRect(-radius, center - radius, radius + radius, radius + radius)
}

function pavedLot(ctx: CanvasRenderingContext2D, item: ZoneItem, mass: Mass, night: boolean): void {
  const { left, back, width, height, opacity, margin, seam } = LOT
  ctx.globalAlpha = opacity
  ctx.fillStyle = night ? mass.dark : mass.base
  ctx.fillRect(left, back, width, height)
  ctx.fillStyle = 'rgba(10,20,27,.44)'
  ctx.fillRect(left, back, width, margin)
  ctx.fillRect(left, back, seam, height)
  ctx.globalAlpha = 1
  if (item.feature === 'freight-block') yard(ctx, night)
  else footway(ctx, night)
  if (night) spill(ctx)
  if (item.feature !== 'downtown-block') return
  for (const side of [-1, 1]) {
    ctx.save()
    ctx.translate(side * TOPIARY.x, TOPIARY.y)
    ctx.scale(TOPIARY.scale, TOPIARY.scale)
    drawCityPlanter(ctx, item.variant, night)
    ctx.restore()
  }
}

/** Project the footprint in the same world-space sun direction at every street heading. */
function castShadow(ctx: CanvasRenderingContext2D, mass: Mass, angle: number, night: boolean): void {
  const sun = WORLD_LIGHTING.sunShadowDirection
  const dx = mass.cast * (sun.x * Math.cos(angle) + sun.y * Math.sin(angle))
  const dy = mass.cast * (sun.y * Math.cos(angle) - sun.x * Math.sin(angle))
  const x = Math.sign(dx) * mass.width * HALF
  const y = Math.sign(dy) * mass.depth * HALF
  ctx.fillStyle = night ? 'rgba(1,8,20,.59)' : 'rgba(31,36,51,.44)'
  ctx.beginPath()
  ctx.moveTo(-x, -y)
  ctx.lineTo(x, -y)
  ctx.lineTo(x + dx, -y + dy)
  ctx.lineTo(x + dx, y + dy)
  ctx.lineTo(-x + dx, y + dy)
  ctx.lineTo(-x, y)
  ctx.closePath()
  ctx.fill()
}

/** Draw all pavement and shadows below the entire block, including its planted edges. */
export function drawBlockGround(ctx: CanvasRenderingContext2D, item: ZoneItem, night: boolean): void {
  const feature = item.feature
  if (feature !== 'old-town-block' && feature !== 'downtown-block' && feature !== 'freight-block') return
  const mass = PLAN[feature]
  ctx.save()
  ctx.translate(item.x, item.y)
  ctx.rotate(item.angle)
  ctx.scale(item.size / LOT.unit, item.size / LOT.unit)
  pavedLot(ctx, item, mass, night)
  castShadow(ctx, mass, item.angle, night)
  ctx.restore()
}
