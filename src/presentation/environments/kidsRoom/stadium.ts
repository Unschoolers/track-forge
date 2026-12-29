import { TAU } from '@/domain/config'
import { fillArtEllipse, flatArtColor, reliefFill, softArtShadow } from '../zoneArtMaterials'

const TILE = { width: 768, height: 512 }
const HALF = .5
const ROW_PAIR = 2
const CURVE = { amplitude: 20, pitch: 16 }
const TIER = { top: 46, count: 7, rise: 37, depth: 33, rim: 3, hollow: 9, seatLip: 15 }
const LOWER = TIER.top + TIER.count * TIER.rise
const CONCOURSE = {
  floorStops: [
    { at: 0, color: '#235768' },
    { at: .66, color: '#214459' },
    { at: .86, color: '#337d87' },
    { at: 1, color: '#235768' },
  ],
  bands: [
    { y: 341, width: 22, color: '#15334b' },
    { y: 338, width: 5, color: '#93aeba' },
    { y: 352, width: 2, color: '#5a92a1' },
    { y: 385, width: 3, color: '#78a1a5' },
    { y: 477, width: 8, color: '#2c7280' },
    { y: 483, width: 2, color: '#73a6ab' },
  ],
  braces: 'M84 386 V485 M118 386 V485 M244 386 V485 M337 385 V485 M411 387 V485 M508 388 V485 M698 386 V486',
  joints: 'M47 4 V46 M186 4 V55 M357 4 V46 M495 4 V37 M612 4 V40 M749 4 V35',
  logos: [
    'M36 434 l16 -19 h8 l-13 19 13 19 h-8z M62 434 l16 -19 h8 l-13 19 13 19 h-8z',
    'M306 432 l-16 -19 h-8 l13 19 -13 19 h8z M332 432 l-16 -19 h-8 l13 19 -13 19 h8z',
    'M731 433 l-16 -19 h-8 l13 19 -13 19 h8z',
  ],
  finish: 'M428 415 h14 v14 h-14z M442 429 h14 v14 h-14z M428 443 h14 v14 h-14z',
}

function bankY(x: number, row: number): number {
  return row + Math.sin(x / TILE.width * TAU) * CURVE.amplitude
}

function bankLine(path: Path2D, y: number, reverse: boolean): void {
  const step = reverse ? -CURVE.pitch : CURVE.pitch
  const start = reverse ? TILE.width : 0
  const end = reverse ? 0 : TILE.width
  for (let x = start; x !== end; x += step) path.lineTo(x, bankY(x, y))
  path.lineTo(end, bankY(end, y))
}

function bankFill(ctx: CanvasRenderingContext2D, y: number, depth: number, fill: string | CanvasGradient): void {
  const path = new Path2D()
  path.moveTo(0, y)
  bankLine(path, y, false)
  bankLine(path, y + depth, true)
  path.closePath()
  ctx.fillStyle = fill
  ctx.fill(path)
}

function drawConcourse(ctx: CanvasRenderingContext2D, night: boolean): void {
  const floor = ctx.createLinearGradient(0, 0, 0, TILE.height)
  for (const stop of CONCOURSE.floorStops) floor.addColorStop(stop.at, flatArtColor(stop.color, night))
  ctx.fillStyle = floor
  ctx.fillRect(0, 0, TILE.width, TILE.height)

  ctx.lineWidth = 1
  ctx.strokeStyle = flatArtColor('#2b5967', night)
  ctx.stroke(new Path2D(CONCOURSE.braces))
  ctx.stroke(new Path2D(CONCOURSE.joints))
  for (const band of CONCOURSE.bands) bankFill(ctx, band.y, band.width, flatArtColor(band.color, night))
  ctx.fillStyle = flatArtColor('#70a9ab', night)
  for (const logo of CONCOURSE.logos) ctx.fill(new Path2D(logo))
  ctx.fill(new Path2D(CONCOURSE.finish))
}

const FAN = {
  step: 22, first: 12, phase: 7, y: 20,
  shadow: { x: 3.6, y: 6, rx: 10.8, ry: 8.3 },
  shoulders: { x: 0, y: 5.4, rx: 8.6, ry: 6.2 },
  head: { x: 0, y: -1, rx: 6.5, ry: 6 },
  snout: { x: 0, y: 1.6, rx: 3.25, ry: 2.1 },
  ear: { left: -5.1, right: 5.1, y: -4.6, rx: 2.55, ry: 3 },
  earLining: { y: -4.1, rx: 1.25, ry: 1.4 },
  eyes: { left: -2.2, right: 2.2, y: .1, rx: .72, ry: .87 },
  gleam: { x: -2.2, y: -3.7, rx: 2.2, ry: .8 },
}

const SUPPORTERS = [
  { jersey: ['#27b9ca', '#ffd176', '#91d0e0'], fabric: ['#dca56d', '#8abacc', '#efd5a2'] },
  { jersey: ['#e37555', '#ebad65', '#f59685'], fabric: ['#e2a07a', '#b56753', '#efd5a2'] },
  { jersey: ['#ad7ce3', '#6ca9db', '#f088a0'], fabric: ['#dba0a4', '#a69bbb', '#edc3a2'] },
  { jersey: ['#66bfb9', '#f8cb6d', '#5baad5'], fabric: ['#e0af7b', '#b67455', '#e6c4a6'] },
] as const

function supporterColors(x: number): typeof SUPPORTERS[number] {
  if (x < AISLES.east) return SUPPORTERS[0]
  if (x < AISLES.center) return SUPPORTERS[1]
  if (x < AISLES.west) return SUPPORTERS[2]
  return SUPPORTERS[3]
}

function fanColor(colors: readonly [string, string, string], index: number): string {
  const [main, contrast, accent] = colors
  const phase = index % colors.length
  if (phase === 0) return main
  return phase === 1 ? contrast : accent
}

function fanPaint(ctx: CanvasRenderingContext2D, night: boolean, x: number, row: number): void {
  const colors = supporterColors(x)
  const pattern = Math.round(x / FAN.step) + row
  const jersey = fanColor(colors.jersey, pattern)
  const fur = fanColor(colors.fabric, pattern + row)
  const fabric = flatArtColor(fur, night)
  const earLining = flatArtColor('#9e635b', night)
  const ink = flatArtColor('#302b39', night)
  fillArtEllipse(ctx, FAN.shadow, 'rgba(11,21,39,.55)')
  fillArtEllipse(ctx, FAN.shoulders, reliefFill(ctx, FAN.shoulders, { albedo: jersey, finish: 'cloth' }, night))
  for (const earX of [FAN.ear.left, FAN.ear.right]) {
    fillArtEllipse(ctx, { ...FAN.ear, x: earX }, fabric)
    fillArtEllipse(ctx, { ...FAN.earLining, x: earX }, earLining)
  }
  fillArtEllipse(ctx, FAN.head, reliefFill(ctx, FAN.head, { albedo: fur, finish: 'cloth' }, night))
  fillArtEllipse(ctx, FAN.snout, flatArtColor('#eec0a0', night))
  fillArtEllipse(ctx, FAN.gleam, night ? 'rgba(227,238,247,.19)' : 'rgba(255,239,211,.44)')
  for (const eyeX of [FAN.eyes.left, FAN.eyes.right]) fillArtEllipse(ctx, { ...FAN.eyes, x: eyeX }, ink)
}

function paintSupporters(ctx: CanvasRenderingContext2D, night: boolean, y: number, row: number): void {
  const first = FAN.first + (row % ROW_PAIR) * FAN.phase
  for (let x = first; x < TILE.width - FAN.first; x += FAN.step) {
    ctx.save()
    ctx.translate(x, bankY(x, y) + FAN.y)
    fanPaint(ctx, night, x, row)
    ctx.restore()
  }
}

function drawBleachers(ctx: CanvasRenderingContext2D, night: boolean): void {
  bankFill(ctx, TIER.top - TIER.hollow, LOWER - TIER.top + TIER.depth, flatArtColor('#14263c', night))
  bankFill(ctx, TIER.top - TIER.hollow, TIER.rim, flatArtColor('#6da9b7', night))
  for (let row = 0; row < TIER.count; row++) {
    const y = TIER.top + row * TIER.rise
    bankFill(ctx, y, TIER.depth, flatArtColor('#365266', night))
    bankFill(ctx, y, TIER.seatLip, flatArtColor(row % ROW_PAIR ? '#4d7c95' : '#528da6', night))
    bankFill(ctx, y, TIER.rim, flatArtColor('#8db8c0', night))
    bankFill(ctx, y + TIER.depth - TIER.rim, TIER.rim, flatArtColor('#1c354c', night))
    paintSupporters(ctx, night, y, row)
  }
}

const AISLES = { east: 138, center: 385, west: 632 }
const STAIR = {
  center: 2, rim: 'M-16 1 C-24 75 11 110 3 208 Q0 244 8 265',
  core: 'M-13 1 C-21 75 14 110 6 208 Q3 244 11 265',
  lamps: 'M-23 12 l21 1 M-26 48 l22 1 M-20 84 l21 -2 M-9 120 l21 -2 M-5 157 h22 M-5 193 h22 M-7 229 h22 M-4 247 l23 -2',
  steps: 'M-25 30 h22 M-25 66 l22 -1 M-15 102 l22 -2 M-6 139 l22 -2 M-4 175 h22 M-6 211 h22 M-4 264 l25 -2',
  rimWidth: 34, coreWidth: 26, lampWidth: 2.5,
}

function drawAisles(ctx: CanvasRenderingContext2D, night: boolean): void {
  const rim = new Path2D(STAIR.rim)
  const core = new Path2D(STAIR.core)
  const steps = new Path2D(STAIR.steps)
  const lamps = new Path2D(STAIR.lamps)
  for (const x of Object.values(AISLES)) {
    ctx.save()
    ctx.translate(x, bankY(x, TIER.top) + STAIR.center)
    ctx.lineWidth = STAIR.rimWidth
    ctx.strokeStyle = flatArtColor('#192d43', night)
    ctx.stroke(rim)
    ctx.lineWidth = STAIR.coreWidth
    ctx.strokeStyle = flatArtColor('#507e92', night)
    ctx.stroke(core)
    ctx.lineWidth = STAIR.lampWidth
    ctx.strokeStyle = flatArtColor('#2c4f69', night)
    ctx.stroke(steps)
    ctx.strokeStyle = night ? '#b6d78b' : '#e7d085'
    ctx.stroke(lamps)
    ctx.restore()
  }
}

const FLAG = {
  checkPair: 2, rows: 3, columns: 4, panel: 5, stride: 32, start: 9, y: 318,
  silhouette: 'M0 0 Q9 -1 21 3 L17 11 L21 18 Q9 15 0 15 Z',
  wave: 'M1 4 Q10 3 18 7 M1 12 Q10 11 17 15',
}
const RAIL = { y: 311, depth: 7, rim: 2, post: 5, height: 22 }

function drawFlag(ctx: CanvasRenderingContext2D, night: boolean, x: number): void {
  ctx.save()
  ctx.translate(x, bankY(x, FLAG.y))
  const outline = new Path2D(FLAG.silhouette)
  ctx.fillStyle = flatArtColor('#eee7cb', night)
  ctx.fill(outline)
  ctx.clip(outline)
  ctx.fillStyle = flatArtColor('#283447', night)
  for (let row = 0; row < FLAG.rows; row++) {
    for (let col = row % FLAG.checkPair; col < FLAG.columns; col += FLAG.checkPair) {
      ctx.fillRect(col * FLAG.panel, row * FLAG.panel, FLAG.panel, FLAG.panel)
    }
  }
  ctx.strokeStyle = 'rgba(255,237,202,.25)'
  ctx.lineWidth = 1
  ctx.stroke(new Path2D(FLAG.wave))
  ctx.restore()
}

function drawRail(ctx: CanvasRenderingContext2D, night: boolean): void {
  bankFill(ctx, RAIL.y, RAIL.depth, flatArtColor('#18364e', night))
  bankFill(ctx, RAIL.y, RAIL.rim, flatArtColor('#99c9d0', night))
  for (let x = FLAG.start; x < TILE.width; x += FLAG.stride) {
    ctx.fillStyle = flatArtColor('#6a97a2', night)
    ctx.fillRect(x, bankY(x, RAIL.y), RAIL.post, RAIL.height)
    drawFlag(ctx, night, x)
  }
}

const RIGS = [
  { x: 151, y: 406, angle: -.07 },
  { x: 596, y: 406, angle: .08 },
]

const GIRDERS = {
  frame: 'M-65 12 L-44 67 H43 L63 12 Z M-54 24 H53 M-49 47 H48 M-54 24 L-25 47 -18 24 8 47 17 24 38 47 52 24 M-49 47 L-23 66 -10 47 9 66 23 47 35 66 47 47',
  feet: 'M-51 62 h21 v18 h-21z M31 62 h21 v18 h-21z',
  frameWidth: 5.5, rimWidth: 2.2,
  shadows: 'M-56 58 L-36 71 6 96 H-22 Z M44 59 L55 73 112 91 H82 Z M-61 11 L-43 22 111 48 122 43 Z',
  contact: { x: 12, y: 67, rx: 92, ry: 17, alpha: .54 },
}

const LIGHT = {
  housing: { x: -74, y: -19, w: 148, h: 41, corner: 7 },
  face: { x: -69, y: -15, w: 138, h: 28, corner: 4 },
  lamps: { count: 7, start: -57, stride: 19, hot: 5.8, radius: 8, x: -1.2, y: -2.4, gleam: 2.7 },
  beam: { at: -8, radius: 115, center: -49, blur: 13, middle: .42 },
  faceColor: '#bbcfd2',
  outline: '#1d2b39',
}

function drawRigSupport(ctx: CanvasRenderingContext2D, night: boolean): void {
  softArtShadow(ctx, GIRDERS.contact, night, GIRDERS.contact.alpha)
  ctx.fillStyle = night ? 'rgba(5,15,27,.49)' : 'rgba(11,25,39,.32)'
  ctx.fill(new Path2D(GIRDERS.shadows))
  ctx.fillStyle = flatArtColor('#183546', night)
  ctx.fill(new Path2D(GIRDERS.feet))
  const frame = new Path2D(GIRDERS.frame)
  ctx.strokeStyle = flatArtColor('#233748', night)
  ctx.lineWidth = GIRDERS.frameWidth
  ctx.stroke(frame)
  ctx.strokeStyle = flatArtColor('#aac0bf', night)
  ctx.lineWidth = GIRDERS.rimWidth
  ctx.stroke(frame)
}

function drawLightGlow(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { at, radius, center, blur, middle } = LIGHT.beam
  const glow = ctx.createRadialGradient(0, at, blur, 0, center, radius)
  glow.addColorStop(0, night ? 'rgba(214,245,239,.6)' : 'rgba(237,252,235,.29)')
  glow.addColorStop(middle, night ? 'rgba(148,239,245,.23)' : 'rgba(194,237,220,.12)')
  glow.addColorStop(1, 'rgba(155,244,248,0)')
  fillArtEllipse(ctx, { x: 0, y: center, rx: radius, ry: radius }, glow)
}

function fillHousing(ctx: CanvasRenderingContext2D, shape: typeof LIGHT.housing, fill: string | CanvasGradient): void {
  ctx.fillStyle = fill
  ctx.beginPath()
  ctx.roundRect(shape.x, shape.y, shape.w, shape.h, shape.corner)
  ctx.fill()
}

function drawLightBank(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { housing, face, lamps } = LIGHT
  const casing = { x: 0, y: 0, rx: housing.w * HALF, ry: housing.h * HALF }
  fillHousing(ctx, housing, reliefFill(ctx, casing, { albedo: '#55758b', finish: 'matte' }, night))
  fillHousing(ctx, face, flatArtColor(LIGHT.outline, night))
  for (let index = 0; index < lamps.count; index++) {
    const x = lamps.start + index * lamps.stride
    fillArtEllipse(ctx, { x, y: 0, rx: lamps.radius, ry: lamps.radius }, flatArtColor(LIGHT.faceColor, night))
    fillArtEllipse(ctx, { x, y: 0, rx: lamps.hot, ry: lamps.hot }, night ? '#d5fbfd' : '#f5efd9')
    fillArtEllipse(ctx, { x: x + lamps.x, y: lamps.y, rx: lamps.gleam, ry: lamps.gleam }, '#fffced')
  }
}

export function drawStadium(ctx: CanvasRenderingContext2D, night: boolean): void {
  ctx.save()
  drawConcourse(ctx, night)
  drawBleachers(ctx, night)
  drawAisles(ctx, night)
  drawRail(ctx, night)
  for (const rig of RIGS) {
    ctx.save()
    ctx.translate(rig.x, rig.y)
    ctx.rotate(rig.angle)
    drawLightGlow(ctx, night)
    drawRigSupport(ctx, night)
    drawLightBank(ctx, night)
    ctx.restore()
  }
  ctx.restore()
}
