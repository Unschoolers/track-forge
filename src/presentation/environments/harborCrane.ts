import { YARD } from './craneMotion'
import { drawContainer } from './cityscape/containers'
import { projectSunShadow } from '@/phaser/rendering/lighting'

// The boom projects beyond the standard lot. The margin includes the
// southeast shadow and the thickness of the open lattice at its tip.
export const BOOM = { reach: 1.04, margin: .36, unit: 100 }
const HALF = .5
const SUPPORT = {
  offset: 41, bed: { x: -17, y: -19, width: 34, depth: 15 },
  pier: { x: -3, y: -41, width: 6, depth: 36 },
  bracket: { x: -2, y: -39, width: 4, depth: 11 },
  shade: { x: -44, y: -39, width: 88, depth: 8 },
}
const PORTAL_Y = 24
const LEG_X = 14
const LEGS = [-LEG_X, LEG_X]
const HEIGHT = 20
const BOOM_SHADOW = projectSunShadow({ x: 0, y: 0 }, HEIGHT)
const BOOM_ROOT = { y: 0, halfWidth: 5 }
const BOOM_TIP = { y: BOOM.reach * BOOM.unit, halfWidth: 2.7 }
const BOOM_JOINTS = [
  { y: 12, halfWidth: 6.8 }, { y: 24, halfWidth: 7.4 }, { y: 36, halfWidth: 6.8 },
  { y: 48, halfWidth: 6 }, { y: 60, halfWidth: 5.2 }, { y: 72, halfWidth: 4.4 },
  { y: 84, halfWidth: 3.8 }, { y: 94, halfWidth: 3.2 }, BOOM_TIP,
] as const
const FOOT = {
  base: { x: -5, y: 19, width: 10, depth: 11 },
  plate: { x: -4.2, y: 19.6, width: 8.4, depth: 9.1 },
  edge: { x: -3.6, y: 27.4, width: 7.2, depth: .9 },
}
const PORTAL = {
  beam: { x: -17, y: 21, width: 34, depth: 6 },
  top: { x: -16.6, y: 21.5, width: 33.2, depth: 4.1 },
  edge: { x: -16.6, y: 21.5, width: 33.2, depth: .75 },
  hazard: { x: -15.5, y: 22.4, width: 10, depth: 3.2 },
  stripe: { x: -15.2, endX: -5.5, spacing: 2.5, slant: 1.7, fromY: 25.5, toY: 22.5 },
}
const CABIN = {
  body: { x: 9, y: 26, width: 11, depth: 9 },
  top: { x: 9.6, y: 26.6, width: 9.8, depth: 7.5 },
  panes: { x: 10.3, y: 29.8, width: 8.4, depth: 3.4 },
  sill: { x: 10.3, y: 32.6, width: 8.4, depth: .6 },
  mullion: { x: 14.1, y: 29.8, width: .75, depth: 3.4 },
  serviceMount: { x: 10.4, y: 27, width: 8.2, depth: 1.65 },
  serviceStrip: { x: 11, y: 27.45, width: 7, depth: .7 },
}
const TROLLEY = {
  frame: { x: -5.2, y: 67, width: 10.4, depth: 5.6 },
  link: { x: -1.15, y: 72.6, width: 2.3, depth: 3.5 },
  carriage: { x: -3.1, y: 67.7, width: 6.2, depth: 3.8 },
  west: { x: -4.8, y: 67.65, width: 1.65, depth: 4 },
  east: { x: 3.15, y: 67.65, width: 1.65, depth: 4 },
  hook: { x: -1.1, y: 74.9, width: 2.2, depth: 1.4 },
}
const BEACON = { y: 21.9, lens: .85, core: .55, radius: 3.4, color: '#ff412a68', fade: '#ff412a00' }
const NOSE_INSET = .6
const NAVIGATION = {
  y: BOOM_TIP.y - NOSE_INSET, core: .38, radius: 2.5, color: '#ff385854', fade: '#ff385800',
  mount: { x: -1.2, y: -1, width: 2.4, depth: 1.95 },
  lens: { x: -.72, y: -.65, width: 1.44, depth: 1.3 },
  pin: { x: -.27, y: -.24, width: .54, depth: .48 },
}

const DAY = {
  rim: '#27383b', steel: '#5a747a', edge: '#98a7a1',
  yellow: '#e3a939', gold: '#f9d477', brace: '#bf882d',
  glazing: '#578d94', glassEdge: '#b4c8ba', beacon: '#da5140',
} as const
const NIGHT = {
  rim: '#192636', steel: '#3b4f60', edge: '#657487',
  yellow: '#a37b3c', gold: '#cca263', brace: '#8e6939',
  glazing: '#608c9a', glassEdge: '#9bb5b7', beacon: '#ffac81',
} as const
type Palette = Record<keyof typeof DAY, string>
// The trolley over the street stays small. The second hoist carries a
// refrigerated box just inside the portal, within the existing yard stamp.
const LOAD = { x: -20, y: 4, width: 40, height: 12, finish: 'vermilion' } as const
const HOIST = {
  drum: { x: -8, y: -10, width: 16, depth: 11 },
  housing: { x: -7, y: -9, width: 14, depth: 9 },
  axle: { x: -4, y: -8, width: 8, depth: 7 },
  spreader: { x: -17, y: 8, width: 34, depth: 4 },
  flange: { x: -16.6, y: 8.4, width: 33.2, depth: 2 },
  pin: { x: -1, y: 5, width: 2, depth: 10 },
  rib: { x: -3, y: -7, width: .7, depth: 5 },
  pinOffset: 16, coilPitch: 2, lastCoil: 6, cable: .82, anchor: -6, hinge: 10, head: 4,
}

function drawDrum(ctx: CanvasRenderingContext2D, palette: Palette): void {
  const { drum, housing, axle, rib, coilPitch, lastCoil } = HOIST
  ctx.fillStyle = palette.rim
  fillPart(ctx, drum)
  ctx.fillStyle = palette.yellow
  fillPart(ctx, housing)
  ctx.fillStyle = palette.rim
  fillPart(ctx, axle)
  ctx.fillStyle = palette.edge
  for (let offset = 0; offset <= lastCoil; offset += coilPitch) fillPart(ctx, rib, offset)
}

function drawHoist(ctx: CanvasRenderingContext2D, palette: Palette, night: boolean): void {
  const { spreader, flange, pin, pinOffset, cable, anchor, hinge, head } = HOIST
  drawContainer(ctx, LOAD, night, false)
  drawDrum(ctx, palette)
  ctx.fillStyle = palette.rim
  fillPart(ctx, spreader)
  ctx.fillStyle = palette.yellow
  fillPart(ctx, flange)
  ctx.beginPath()
  for (const x of [-pinOffset, pinOffset]) {
    ctx.fillStyle = palette.gold
    fillPart(ctx, pin, x)
    ctx.moveTo(x, hinge)
    ctx.lineTo(Math.sign(x) * head, anchor)
  }
  ctx.lineWidth = cable
  ctx.strokeStyle = palette.rim
  ctx.stroke()
}


function fillPart(ctx: CanvasRenderingContext2D, { x, y, width, depth }: {
  readonly x: number; readonly y: number; readonly width: number; readonly depth: number
}, offsetX = 0, offsetY = 0): void {
  ctx.fillRect(x + offsetX, y + offsetY, width, depth)
}

function traceBraces(ctx: CanvasRenderingContext2D): void {
  let start = BOOM_ROOT
  let side = 1
  for (const end of BOOM_JOINTS) {
    ctx.moveTo(start.halfWidth * side, start.y)
    ctx.lineTo(end.halfWidth * -side, end.y)
    ctx.lineTo(end.halfWidth * side, end.y)
    start = end
    side = -side
  }
}

function traceRails(ctx: CanvasRenderingContext2D): void {
  for (const side of [-1, 1]) {
    ctx.moveTo(BOOM_ROOT.halfWidth * side, BOOM_ROOT.y)
    for (const joint of BOOM_JOINTS) ctx.lineTo(joint.halfWidth * side, joint.y)
  }
  ctx.moveTo(-BOOM_ROOT.halfWidth, BOOM_ROOT.y)
  ctx.lineTo(BOOM_ROOT.halfWidth, BOOM_ROOT.y)
}

function drawShadow(ctx: CanvasRenderingContext2D, angle: number, night: boolean, moving: boolean): void {
  const cosine = Math.cos(angle)
  const sine = Math.sin(angle)
  const dx = BOOM_SHADOW.x * cosine + BOOM_SHADOW.y * sine
  const dy = BOOM_SHADOW.y * cosine - BOOM_SHADOW.x * sine
  ctx.save()
  ctx.strokeStyle = night ? '#050d1b3b' : '#20282d54'
  ctx.fillStyle = ctx.strokeStyle
  ctx.beginPath()
  for (const x of LEGS) {
    ctx.moveTo(x, PORTAL_Y)
    ctx.lineTo(x + dx, PORTAL_Y + dy)
  }
  ctx.lineWidth = 3.8
  ctx.stroke()
  ctx.translate(dx, dy)
  if (moving) fillPart(ctx, SUPPORT.shade, -dx * HALF, -dy * HALF)
  else ctx.fillRect(LOAD.x, LOAD.y, LOAD.width, LOAD.height)
  fillPart(ctx, HOIST.drum)
  fillPart(ctx, PORTAL.beam)
  fillPart(ctx, CABIN.body)
  fillPart(ctx, TROLLEY.frame)
  // The same open bays that reveal the road also let sunlight pass through.
  ctx.beginPath()
  traceBraces(ctx)
  ctx.lineWidth = 1.5
  ctx.stroke()
  ctx.beginPath()
  traceRails(ctx)
  ctx.lineWidth = 2.7
  ctx.stroke()
  ctx.restore()
}

function drawFeet(ctx: CanvasRenderingContext2D, palette: Palette): void {
  for (const x of LEGS) {
    ctx.fillStyle = palette.rim
    fillPart(ctx, FOOT.base, x)
    ctx.fillStyle = palette.steel
    fillPart(ctx, FOOT.plate, x)
    ctx.fillStyle = palette.edge
    fillPart(ctx, FOOT.edge, x)
  }
}

function drawPortal(ctx: CanvasRenderingContext2D, palette: Palette): void {
  ctx.fillStyle = palette.rim
  fillPart(ctx, PORTAL.beam)
  ctx.fillStyle = palette.steel
  fillPart(ctx, PORTAL.top)
  ctx.fillStyle = palette.edge
  fillPart(ctx, PORTAL.edge)

  ctx.fillStyle = palette.yellow
  fillPart(ctx, PORTAL.hazard)
  ctx.strokeStyle = palette.rim
  ctx.lineWidth = 1.35
  ctx.beginPath()
  const stripe = PORTAL.stripe
  for (let x = stripe.x; x < stripe.endX; x += stripe.spacing) {
    ctx.moveTo(x, stripe.fromY)
    ctx.lineTo(x + stripe.slant, stripe.toY)
  }
  ctx.stroke()

  ctx.fillStyle = palette.rim
  fillPart(ctx, CABIN.body)
  ctx.fillStyle = palette.steel
  fillPart(ctx, CABIN.top)
  ctx.fillStyle = palette.glazing
  fillPart(ctx, CABIN.panes)
  ctx.fillStyle = palette.glassEdge
  fillPart(ctx, CABIN.sill)
  ctx.fillStyle = palette.rim
  fillPart(ctx, CABIN.mullion)
}

function drawBoom(ctx: CanvasRenderingContext2D, palette: Palette): void {
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.beginPath()
  traceBraces(ctx)
  ctx.strokeStyle = palette.rim
  ctx.lineWidth = 2.35
  ctx.stroke()
  ctx.strokeStyle = palette.brace
  ctx.lineWidth = 1.3
  ctx.stroke()
  ctx.beginPath()
  traceRails(ctx)
  ctx.strokeStyle = palette.rim
  ctx.lineWidth = 3.65
  ctx.stroke()
  ctx.strokeStyle = palette.yellow
  ctx.lineWidth = 2.45
  ctx.stroke()
  ctx.strokeStyle = palette.gold
  ctx.lineWidth = .65
  ctx.stroke()
}

function drawTrolley(ctx: CanvasRenderingContext2D, palette: Palette): void {
  ctx.fillStyle = palette.rim
  fillPart(ctx, TROLLEY.frame)
  fillPart(ctx, TROLLEY.link)
  ctx.fillStyle = palette.steel
  fillPart(ctx, TROLLEY.carriage)
  ctx.fillStyle = palette.yellow
  fillPart(ctx, TROLLEY.west)
  fillPart(ctx, TROLLEY.east)
  ctx.fillStyle = palette.gold
  fillPart(ctx, TROLLEY.hook)
}

function drawBeaconHalo(ctx: CanvasRenderingContext2D, x: number, { y, core, radius, color, fade }: {
  readonly y: number; readonly core: number; readonly radius: number; readonly color: string; readonly fade: string
}): void {
  const glow = ctx.createRadialGradient(x, y, core, x, y, radius)
  glow.addColorStop(0, color)
  glow.addColorStop(1, fade)
  ctx.fillStyle = glow
  ctx.fillRect(x - radius, y - radius, radius + radius, radius + radius)
}

function drawBeacons(ctx: CanvasRenderingContext2D, palette: Palette, night: boolean): void {
  const { y, lens } = BEACON
  if (night) for (const x of LEGS) drawBeaconHalo(ctx, x, BEACON)
  ctx.fillStyle = palette.beacon
  for (const x of LEGS) ctx.fillRect(x - lens, y - lens, lens + lens, lens + lens)
}

function drawNavigation(ctx: CanvasRenderingContext2D): void {
  drawBeaconHalo(ctx, 0, NAVIGATION)
  ctx.fillStyle = NIGHT.rim
  fillPart(ctx, NAVIGATION.mount, 0, NAVIGATION.y)
  ctx.fillStyle = '#e94759'
  fillPart(ctx, NAVIGATION.lens, 0, NAVIGATION.y)
  ctx.fillStyle = '#fff0d3'
  fillPart(ctx, NAVIGATION.pin, 0, NAVIGATION.y)
}

function drawCabinLight(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = NIGHT.rim
  fillPart(ctx, CABIN.serviceMount)
  ctx.fillStyle = '#7cd2c5'
  fillPart(ctx, CABIN.serviceStrip)
}

/** The travelling bridge has two pier legs and a pair of loading beds.
 * Their contact patches stay fixed when the camera passes the upper steel. */
function drawLoadingBeds(ctx: CanvasRenderingContext2D, night: boolean, palette: Palette): void {
  const { pier, bed, bracket } = SUPPORT
  for (const sign of [-1, 1]) {
    const x = sign * YARD.bay
    ctx.fillStyle = palette.rim
    fillPart(ctx, bed, x)
    fillPart(ctx, pier, sign * SUPPORT.offset)
    ctx.fillStyle = palette.edge
    fillPart(ctx, bracket, sign * SUPPORT.offset)
    const left = x - YARD.width * HALF
    drawContainer(ctx, { x: left, y: YARD.deck - YARD.depth * HALF, width: YARD.width,
      height: YARD.depth, finish: sign < 0 ? 'reef' : 'cobalt' }, night, false)
  }
}

/** Centred on the drum. The high cantilever moves as one rigid piece. */
export function drawUpperBoom(ctx: CanvasRenderingContext2D, night: boolean): void {
  const palette = night ? NIGHT : DAY
  drawDrum(ctx, palette)
  drawBoom(ctx, palette)
  drawTrolley(ctx, palette)
  if (night) drawNavigation(ctx)
}

/** Lot-local plan view. The caller supplies the baked lot's world heading. */
export function drawHarborCrane(ctx: CanvasRenderingContext2D, angle: number, night: boolean, moving = false): void {
  const palette = night ? NIGHT : DAY
  ctx.save()
  drawShadow(ctx, angle, night, moving)
  drawFeet(ctx, palette)
  if (moving) drawLoadingBeds(ctx, night, palette)
  else drawHoist(ctx, palette, night)
  drawPortal(ctx, palette)
  if (!moving) {
    drawBoom(ctx, palette)
    drawTrolley(ctx, palette)
  }
  drawBeacons(ctx, palette, night)
  if (night && !moving) drawNavigation(ctx)
  if (night) drawCabinLight(ctx)
  ctx.restore()
}
