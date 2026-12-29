import { drawDesertGround } from './desert/forecourt'
import { houseLightsOn } from './districtCatalog'
import { drawStreetConnections } from './streetConnections'
import { districtAccent } from './districtNeon'
import { TAU } from '@/domain/config'
import { pavementPoint } from './streetJoins'
import { districtRoof, type DistrictFeature } from './districtSheet'
import { projectSunShadow } from '@/phaser/rendering/lighting'
import { CURB_ACCESS, type ZoneItem } from './zoneItem'

const HALF = .5
const PLAN = {
  'old-town-block': { base: '#565f3e', dark: '#263841' },
  'downtown-block': { base: '#7c8487', dark: '#1d2b3a' },
  'freight-block': { base: '#5e6261', dark: '#182432' },
}
const LOT = { core: 28, edge: 63, opacity: .88, seam: .75 }
const WALK = { top: 28, depth: 19, joints: 6, curb: 2, gutter: 3, entrance: 13, overlap: .012 }
const YARD = { top: 31, apron: 17, length: 11, stripe: 1.1, curb: 1.8, spacing: .43, diagonal: .09 }
const RAIL = { rear: -49, width: 7, gap: 3.8, highlight: .8, curb: 1.35 }
const PORCH = {
  radius: 33, center: 31,
  'old-town-block': ['#ffb259cc', '#ec913000'],
  'downtown-block': ['#90dafbbd', '#498aed00'],
  'freight-block': ['#ffa44da6', '#f57a2500'],
} as const
const PLINTH = {
  warm: { day: ['#cbb9a2', '#a58b77', '#e5d2ae'], night: ['#4c4d5d', '#2d3344', '#786c64'] },
  cool: { day: ['#a8b5ba', '#71868f', '#d0dcdd'], night: ['#344358', '#19273e', '#728593'] },
  stones: ['#ffefca22', '#54240013', '#131e2815', '#fff5e214', '#47607515'],
  trim: 2.7, lip: .8, mortar: .65,
} as const
const TRACK = { sleeper: 2.3, joints: 9, band: 2.6, near: 34, far: 42 }
const SHADOW = { width: .42, depth: .38, freightDepth: .29, inner: .94, outer: 1.03, oval: 1, samples: 7 }

function edgePoint(ctx: CanvasRenderingContext2D, item: ZoneItem, at: number, y: number, start: boolean): void {
  const { x, y: depth } = pavementPoint(item, at, y)
  if (start) ctx.moveTo(x, depth)
  else ctx.lineTo(x, depth)
}

// Extend each shared end by less than a texel at race zoom so separate
// antialiased fills do not let the base pavement show through.
function strip(ctx: CanvasRenderingContext2D, item: ZoneItem, top: number, height: number, color: string | CanvasGradient): void {
  const { joints, overlap } = WALK
  const step = (1 + overlap) / joints
  ctx.beginPath()
  for (let i = -joints; i <= joints; i++) edgePoint(ctx, item, i * step, top, i === -joints)
  for (let i = joints; i >= -joints; i--) edgePoint(ctx, item, i * step, top + height, false)
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
}

// Each course follows the common edge normals. Reuse a small palette of
// inset stones so the sidewalk reads at both editor and race zoom.
function courses(ctx: CanvasRenderingContext2D, item: ZoneItem, top: number, bottom: number): void {
  const { joints } = WALK
  const { stones } = PLINTH
  for (let i = -joints; i < joints; i++) {
    const start = i / joints
    const end = (i + 1) / joints
    ctx.beginPath()
    edgePoint(ctx, item, start, top, true)
    edgePoint(ctx, item, end, top, false)
    edgePoint(ctx, item, end, bottom, false)
    edgePoint(ctx, item, start, bottom, false)
    ctx.closePath()
    ctx.fillStyle = stones[(i + joints) % stones.length] ?? stones[0]
    ctx.fill()
  }
}

function crossJoints(ctx: CanvasRenderingContext2D, item: ZoneItem, top: number, depth: number, joints: number): void {
  ctx.beginPath()
  for (let i = -joints; i < joints; i++) {
    edgePoint(ctx, item, i / joints, top, true)
    edgePoint(ctx, item, i / joints, top + depth, false)
  }
  ctx.stroke()
}

function footway(ctx: CanvasRenderingContext2D, night: boolean, item: ZoneItem): void {
  const { top, depth, joints, curb, gutter, entrance } = WALK
  const { warm, cool, trim, lip, mortar } = PLINTH
  const palette = item.feature === 'old-town-block' ? warm : cool
  const [stone, seam, edge] = night ? palette.night : palette.day
  strip(ctx, item, top, depth, stone)
  ctx.fillRect(-entrance * HALF, top - entrance, entrance, entrance)
  courses(ctx, item, top, top + depth)
  ctx.strokeStyle = seam
  ctx.lineWidth = LOT.seam
  crossJoints(ctx, item, top, depth, joints)
  strip(ctx, item, top + depth * HALF, mortar, seam)
  strip(ctx, item, top + depth - curb - trim, trim, seam)
  strip(ctx, item, top + depth - curb - trim, lip, edge)
  strip(ctx, item, top + depth, gutter, night ? '#121f30' : '#555a5b')
  strip(ctx, item, top + depth - curb, curb, edge)
}

// Align to the bottom house step, lobby threshold and side drive in the lot stamp.
const ACCESS = {
  porch: { y: 30, width: 20 }, lobby: { y: 31, width: 26 },
  drive: { x: 31, y: 27, width: 26 }, joint: 9,
}

function accessDepth(depth: number, bend: number, x: number): number {
  // Use the frontage's road curvature to turn the end of the approach
  // along the sidewalk, especially where the driveway runs off-center.
  return Math.min(depth + bend * x * x / (CURB_ACCESS.unit * HALF), CURB_ACCESS.maxDepth)
}

function accessStrip(
  ctx: CanvasRenderingContext2D,
  strip: { x: number; y: number; width: number; depth: number; bend: number },
  [stone, seam]: readonly [string, string],
): void {
  const { x, y, width, depth, bend } = strip
  const left = x - width * HALF
  const right = x + width * HALF
  const leftEnd = accessDepth(depth, bend, left)
  const rightEnd = accessDepth(depth, bend, right)
  ctx.beginPath()
  ctx.moveTo(left, y)
  ctx.lineTo(right, y)
  ctx.lineTo(right, rightEnd)
  ctx.lineTo(x, accessDepth(depth, bend, x))
  ctx.lineTo(left, leftEnd)
  ctx.closePath()
  ctx.fillStyle = stone
  ctx.fill()
  ctx.fillStyle = seam
  for (let at = y + ACCESS.joint; at < Math.min(leftEnd, rightEnd) - LOT.seam; at += ACCESS.joint) {
    ctx.fillRect(left, at, width, LOT.seam)
  }
}

function walkToCurb(ctx: CanvasRenderingContext2D, item: ZoneItem, depth: number, night: boolean): void {
  const town = item.feature === 'old-town-block'
  const roof = districtRoof(town ? 'old-town-block' : 'downtown-block', item.variant)
  const entry = town ? ACCESS.porch : ACCESS.lobby
  const palette = town ? PLINTH.warm : PLINTH.cool
  const [stone, seam] = night ? palette.night : palette.day
  const bend = item.bend ?? 0
  accessStrip(ctx, { ...entry, x: roof.x, depth, bend }, [stone, seam])
  if (roof.drive) {
    accessStrip(ctx, { ...ACCESS.drive, depth, bend }, night ? ['#394151', '#152135'] : ['#aaa295', '#786e61'])
  }
}

function serviceRail(ctx: CanvasRenderingContext2D, item: ZoneItem, night: boolean): void {
  const { rear, width, gap, highlight, curb } = RAIL
  strip(ctx, item, rear, width, night ? '#0f1723' : '#363838')
  ctx.strokeStyle = night ? '#354050' : '#78634e'
  ctx.lineWidth = TRACK.sleeper
  crossJoints(ctx, item, rear, width, TRACK.joints)
  for (const edge of [rear, rear + gap]) {
    strip(ctx, item, edge + curb, curb, night ? '#333f52' : '#8a8274')
    strip(ctx, item, edge + highlight, highlight, night ? '#5b636a' : '#c0b5a2')
  }
}

function yard(ctx: CanvasRenderingContext2D, night: boolean, item: ZoneItem): void {
  const { top, apron, length, stripe, curb, spacing, diagonal } = YARD
  // The rail, stacking yard and truck lane share the same curved lot edges.
  strip(ctx, item, RAIL.rear, top - RAIL.rear, night ? '#17202d' : '#65635e')
  serviceRail(ctx, item, night)
  const paint = night ? '#8d7347aa' : '#d7b469b8'
  strip(ctx, item, top, apron, night ? '#192332' : '#525454')
  for (const rut of [TRACK.near, TRACK.far]) strip(ctx, item, rut, TRACK.band, '#10171e54')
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

function spill(ctx: CanvasRenderingContext2D, feature: DistrictFeature, item: ZoneItem): void {
  if (feature === 'old-town-block' && !houseLightsOn(item.variant, item.finish ?? 0)) return
  const { radius, center } = PORCH
  const [warm, fade] = PORCH[feature]
  const color = districtAccent(feature, item.variant, item.finish ?? 0)
  const gradient = ctx.createRadialGradient(0, center, 0, 0, center, radius)
  gradient.addColorStop(0, color ? `${color}dc` : warm)
  gradient.addColorStop(1, color ? `${color}00` : fade)
  ctx.fillStyle = gradient
  ctx.fillRect(-radius, center - radius, radius + radius, radius + radius)
}

const COURT = { gardens: ['#414f2e', '#19282c'], plazas: ['#757d80', '#172636'], back: -49, garden: -33, curb: -41, lip: 1.5, fade: .26, side: 49 } as const

// A single bed under adjoining properties. Open ends feather into the
// authored ground. The weathered lot texture is composited over this.
function sharedCourt(ctx: CanvasRenderingContext2D, item: ZoneItem, night: boolean): void {
  const left = item.frontage?.leftNeighbor === item.feature
  const right = item.frontage?.rightNeighbor === item.feature
  if (!left && !right) return
  const { back, garden, curb, lip, fade, side } = COURT
  const town = item.feature === 'old-town-block'
  const tint = (town ? COURT.gardens : COURT.plazas)[night ? 1 : 0]
  const bed = ctx.createLinearGradient(-side, 0, side, 0)
  bed.addColorStop(0, tint + (left ? 'bf' : '00'))
  bed.addColorStop(fade, `${tint}ce`)
  bed.addColorStop(1 - fade, `${tint}ce`)
  bed.addColorStop(1, tint + (right ? 'bf' : '00'))
  strip(ctx, item, back, WALK.top - back, bed)
  if (town) {
    strip(ctx, item, garden, WALK.top - garden, night ? '#30202745' : '#9d674059')
  } else {
    strip(ctx, item, curb, lip, night ? '#7291a380' : '#ced3cd9c')
    strip(ctx, item, curb + lip, lip, '#16253161')
  }
}

function pavedLot(ctx: CanvasRenderingContext2D, item: ZoneItem, feature: keyof typeof PLAN, night: boolean): void {
  const { core, edge, opacity } = LOT
  const mass = PLAN[feature]
  const base = night ? mass.dark : mass.base
  const contact = ctx.createRadialGradient(0, 0, core, 0, 0, edge)
  contact.addColorStop(0, base)
  contact.addColorStop(1, `${base}00`)
  ctx.globalAlpha = opacity
  ctx.fillStyle = contact
  ctx.fillRect(-edge, -edge, edge + edge, edge + edge)
  ctx.globalAlpha = 1
  if (item.feature === 'freight-block') yard(ctx, night, item)
  else {
    sharedCourt(ctx, item, night)
    if (item.curbAccess === undefined) footway(ctx, night, item)
    else walkToCurb(ctx, item, item.curbAccess, night)
  }
  drawStreetConnections(ctx, item, night)
}

function rectangle(ctx: CanvasRenderingContext2D, side: number, dx: number, dy: number, depth: number): void {
  const x = (dx < 0 ? -1 : 1) * side * SHADOW.width
  const y = (dy < 0 ? -1 : 1) * side * depth
  ctx.moveTo(-x, -y)
  ctx.lineTo(x, -y)
  ctx.lineTo(x + dx, -y + dy)
  ctx.lineTo(x + dx, y + dy)
  ctx.lineTo(-x + dx, y + dy)
  ctx.lineTo(-x, y)
  ctx.closePath()
}

function oval(ctx: CanvasRenderingContext2D, side: number, dx: number, dy: number): void {
  const { samples, width, depth } = SHADOW
  for (let i = 0; i <= samples; i++) {
    const x = dx * i / samples
    const y = dy * i / samples
    ctx.moveTo(x + side * width, y)
    ctx.ellipse(x, y, side * width, side * depth, 0, 0, TAU)
  }
}

/** Undo the lot rotation only for the sun vector. The roof and its footprint rotate together. */
function castShadow(ctx: CanvasRenderingContext2D, item: ZoneItem, feature: DistrictFeature, night: boolean): void {
  const roof = districtRoof(feature, item.variant)
  const cast = projectSunShadow({ x: 0, y: 0 }, roof.height)
  const dx = cast.x * Math.cos(item.angle) + cast.y * Math.sin(item.angle)
  const dy = cast.y * Math.cos(item.angle) - cast.x * Math.sin(item.angle)
  const shape = feature === 'downtown-block' && roof.cell === SHADOW.oval ? oval : rectangle
  const depth = feature === 'freight-block' ? SHADOW.freightDepth : SHADOW.depth
  ctx.save()
  ctx.translate(roof.x, roof.y)
  ctx.fillStyle = night ? 'rgba(1,8,20,.16)' : 'rgba(15,24,42,.24)'
  for (const scale of [SHADOW.inner, 1, SHADOW.outer]) {
    ctx.beginPath()
    shape(ctx, roof.side, dx * scale, dy * scale, depth)
    ctx.fill()
  }
  ctx.restore()
}

/** Draw all pavement and shadows below the entire block, including its planted edges. */
export function drawBlockGround(ctx: CanvasRenderingContext2D, item: ZoneItem, night: boolean): void {
  const feature = item.feature
  if (feature !== 'old-town-block' && feature !== 'downtown-block' && feature !== 'freight-block') {
    drawDesertGround(ctx, item, night)
    return
  }
  ctx.save()
  ctx.translate(item.x, item.y)
  ctx.rotate(item.angle)
  ctx.scale(item.size / CURB_ACCESS.unit, item.size / CURB_ACCESS.unit)
  pavedLot(ctx, item, feature, night)
  castShadow(ctx, item, feature, night)
  if (night) spill(ctx, feature, item)
  ctx.restore()
}
