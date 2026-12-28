import { WORLD_LIGHTING } from '@/phaser/rendering/lighting'
import { createGroundTileRandom } from './groundTexture'
import { fillArtEllipse, reliefFill } from './zoneArtMaterials'
import { drawCityPlanter } from './zoneArtCity'
import type { ZoneItem } from './zonePlacement'

const HALF = .5
const PLAN = {
  'old-town-block': { width: 76, depth: 46, cast: 25, base: '#565f3e', dark: '#263841' },
  'downtown-block': { width: 61, depth: 54, cast: 42, base: '#7c8487', dark: '#1d2b3a' },
  'freight-block': { width: 72, depth: 53, cast: 28, base: '#5e6261', dark: '#182432' },
}
const LOT = { unit: 100, core: 28, edge: 63, opacity: .88, seam: .75 }
const WALK = { end: 54, top: 29, depth: 18, joints: 12, curb: 2, gutter: 3, entrance: 13 }
const YARD = { first: -43, last: 43, bay: 12, top: 32, length: 10, stripe: 1.3, buffer: 4 }
const TOPIARY = { x: 39, y: 33, scale: .18 }
const PORCH = { radius: 27, center: 34, warm: 'rgba(255,168,67,.6)', fade: 'rgba(255,145,53,0)' }
type Mass = (typeof PLAN)[keyof typeof PLAN]

// A bounded circular strip connects the pavement through a turn. Each slab
// shares its radial seam with the next, even on the shorter inside edge.
function edgePoint(ctx: CanvasRenderingContext2D, x: number, y: number, bend: number, start: boolean): void {
  const turn = x * bend / WALK.end
  const radius = bend ? WALK.end / bend : 0
  const px = bend ? (radius - y) * Math.sin(turn) : x
  const py = bend ? y + (radius - y) * (1 - Math.cos(turn)) : y
  if (start) ctx.moveTo(px, py)
  else ctx.lineTo(px, py)
}

function strip(ctx: CanvasRenderingContext2D, bend: number, top: number, height: number, color: string): void {
  const { end, joints } = WALK
  const step = (end + end) / joints
  ctx.beginPath()
  for (let i = 0; i <= joints; i++) edgePoint(ctx, i * step - end, top, bend, i === 0)
  for (let i = joints; i >= 0; i--) edgePoint(ctx, i * step - end, top + height, bend, false)
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
}

function footway(ctx: CanvasRenderingContext2D, night: boolean, bend: number): void {
  const { end, top, depth, joints, curb, gutter, entrance } = WALK
  const stone = night ? '#495260' : '#b9b3a4'
  const seam = night ? '#28343f' : '#908f85'
  strip(ctx, bend, top, depth, stone)
  ctx.fillRect(-entrance * HALF, top - entrance, entrance, entrance)
  ctx.beginPath()
  for (let i = 1; i < joints; i++) {
    const x = (end + end) * i / joints - end
    edgePoint(ctx, x, top, bend, true)
    edgePoint(ctx, x, top + depth, bend, false)
  }
  ctx.strokeStyle = seam
  ctx.lineWidth = LOT.seam
  ctx.stroke()
  strip(ctx, bend, top + depth * HALF, LOT.seam, seam)
  strip(ctx, bend, top + depth, gutter, night ? '#1a2430' : '#656969')
  strip(ctx, bend, top + depth - curb, curb, night ? '#697482' : '#e0d8bd')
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

const BORDER = { first: -41, last: 41, y: -32, jitter: 5, pitch: 6, min: 4, range: 4, slope: .8, salt: 0x9e83 }
const LEAVES = ['#48643b', '#5f793d', '#415c42', '#70864b'] as const

function hedge(ctx: CanvasRenderingContext2D, item: ZoneItem, night: boolean): void {
  const { first, last, y, jitter, pitch, min, range, slope, salt } = BORDER
  const random = createGroundTileRandom(item.variant, salt)
  for (let x = first; x < last; x += pitch) {
    const rx = min + random() * range
    const leaf = { x, y: y + (random() - HALF) * jitter, rx, ry: rx * slope }
    const albedo = LEAVES[Math.floor(random() * LEAVES.length)] ?? LEAVES[0]
    fillArtEllipse(ctx, leaf, reliefFill(ctx, leaf, { albedo, finish: 'leaf' }, night))
  }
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
  if (item.feature === 'old-town-block') hedge(ctx, item, night)
  if (item.feature === 'freight-block') yard(ctx, night)
  else footway(ctx, night, item.bend ?? 0)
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
  const x = (dx < 0 ? -1 : 1) * mass.width * HALF
  const y = (dy < 0 ? -1 : 1) * mass.depth * HALF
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
