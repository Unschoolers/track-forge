import { pavementPoint } from './streetJoins'
import { WORLD_LIGHTING } from '@/phaser/rendering/lighting'
import type { ZoneItem } from './zonePlacement'

const HALF = .5
const PLAN = {
  'old-town-block': { width: 76, depth: 46, cast: 25, base: '#565f3e', dark: '#263841' },
  'downtown-block': { width: 61, depth: 54, cast: 42, base: '#7c8487', dark: '#1d2b3a' },
  'freight-block': { width: 72, depth: 53, cast: 28, base: '#5e6261', dark: '#182432' },
}
const LOT = { unit: 100, core: 28, edge: 63, opacity: .88, seam: .75 }
const WALK = { top: 28, depth: 19, joints: 6, curb: 2, gutter: 3, entrance: 13, overlap: .012 }
const YARD = { top: 31, apron: 17, length: 11, stripe: 1.1, curb: 1.8, spacing: .43, diagonal: .09 }
const RAIL = { rear: -49, width: 7, gap: 3.8, highlight: .8, curb: 1.35 }
const PORCH = { radius: 27, center: 34, warm: 'rgba(255,168,67,.6)', fade: 'rgba(255,145,53,0)' }
type Mass = (typeof PLAN)[keyof typeof PLAN]

function edgePoint(ctx: CanvasRenderingContext2D, item: ZoneItem, at: number, y: number, start: boolean): void {
  const { x, y: depth } = pavementPoint(item, at, y)
  if (start) ctx.moveTo(x, depth)
  else ctx.lineTo(x, depth)
}

// Extend each shared end by less than a texel at race zoom so separate
// antialiased fills do not let the base pavement show through.
function strip(ctx: CanvasRenderingContext2D, item: ZoneItem, top: number, height: number, color: string): void {
  const { joints, overlap } = WALK
  const step = (1 + overlap) / joints
  ctx.beginPath()
  for (let i = -joints; i <= joints; i++) edgePoint(ctx, item, i * step, top, i === -joints)
  for (let i = joints; i >= -joints; i--) edgePoint(ctx, item, i * step, top + height, false)
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
}

function footway(ctx: CanvasRenderingContext2D, night: boolean, item: ZoneItem): void {
  const { top, depth, joints, curb, gutter, entrance } = WALK
  const stone = night ? '#454f60' : '#b9b3a4'
  const seam = night ? '#2d3746' : '#979489'
  strip(ctx, item, top, depth, stone)
  ctx.fillRect(-entrance * HALF, top - entrance, entrance, entrance)
  ctx.beginPath()
  for (let i = -joints; i < joints; i++) {
    edgePoint(ctx, item, i / joints, top, true)
    edgePoint(ctx, item, i / joints, top + depth, false)
  }
  ctx.strokeStyle = seam
  ctx.lineWidth = LOT.seam
  ctx.stroke()
  strip(ctx, item, top + depth * HALF, LOT.seam, seam)
  strip(ctx, item, top + depth, gutter, night ? '#1a2430' : '#656969')
  strip(ctx, item, top + depth - curb, curb, night ? '#697482' : '#e0d8bd')
}

function serviceRail(ctx: CanvasRenderingContext2D, item: ZoneItem, night: boolean): void {
  const { rear, width, gap, highlight, curb } = RAIL
  strip(ctx, item, rear, width, night ? '#0f1723' : '#363838')
  for (const edge of [rear, rear + gap]) {
    strip(ctx, item, edge + curb, curb, night ? '#333f52' : '#8a8274')
    strip(ctx, item, edge + highlight, highlight, night ? '#5b636a' : '#c0b5a2')
  }
}

function yard(ctx: CanvasRenderingContext2D, night: boolean, item: ZoneItem): void {
  const { top, apron, length, stripe, curb, spacing, diagonal } = YARD
  serviceRail(ctx, item, night)
  const paint = night ? '#89744e' : '#d3b46d'
  strip(ctx, item, top, apron, night ? '#192332' : '#515356')
  strip(ctx, item, top + apron - curb, curb, night ? '#384150' : '#918b7f')
  strip(ctx, item, top + stripe, stripe, paint)
  ctx.beginPath()
  for (let at = -1 + spacing * HALF; at < 1; at += spacing) {
    edgePoint(ctx, item, at, top + stripe, true)
    edgePoint(ctx, item, at - diagonal, top + length, false)
  }
  ctx.lineWidth = stripe
  ctx.strokeStyle = paint
  ctx.stroke()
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
  const { core, edge, opacity } = LOT
  const base = night ? mass.dark : mass.base
  const contact = ctx.createRadialGradient(0, 0, core, 0, 0, edge)
  contact.addColorStop(0, base)
  contact.addColorStop(1, `${base}00`)
  ctx.globalAlpha = opacity
  ctx.fillStyle = contact
  ctx.fillRect(-edge, -edge, edge + edge, edge + edge)
  ctx.globalAlpha = 1
  if (item.feature === 'freight-block') yard(ctx, night, item)
  else footway(ctx, night, item)
  if (night) spill(ctx)
}

/** Project the footprint in the same world-space sun direction at every street heading. */
function castShadow(ctx: CanvasRenderingContext2D, mass: Mass, angle: number, night: boolean): void {
  const sun = WORLD_LIGHTING.sunShadowDirection
  const dx = mass.cast * (sun.x * Math.cos(angle) + sun.y * Math.sin(angle))
  const dy = mass.cast * (sun.y * Math.cos(angle) - sun.x * Math.sin(angle))
  const x = (dx < 0 ? -1 : 1) * mass.width * HALF
  const y = (dy < 0 ? -1 : 1) * mass.depth * HALF
  ctx.fillStyle = night ? 'rgba(1,8,20,.29)' : 'rgba(31,36,51,.28)'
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
