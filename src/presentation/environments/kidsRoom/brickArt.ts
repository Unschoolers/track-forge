import { raisedCutout } from '../raisedCutout'
import { fillArtEllipse, flatArtColor, reliefFill, softArtShadow } from '../zoneArtMaterials'

interface Box {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

interface BrickLayer extends Box {
  readonly color: string
}

interface Tower {
  readonly layers: readonly [BrickLayer, ...BrickLayer[]]
  readonly height: number
  readonly beacon?: boolean
}

const PLATE = { x: -44, y: -39, w: 86, h: 83, color: '#51933b' }
const GREEN_STUD = { pitch: 7, radius: 1.7, inset: 4 }
const BRICK_STUD = { pitch: 5.5, radius: 1.65, inset: 3.7 }
const EDGE = { bevel: 1.15, thickness: 2.2, shine: '#e4e9c3', shade: '#232e36' }
const STREET = { x: -39, y: 26, w: 76, h: 12, color: '#5d626b' }
const STREET_MARK = { start: -35, y: 31, w: 6, h: 1, pitch: 10, end: 37 }
const PLATE_SHADOW = { x: 5, y: 7, rx: 54, ry: 49 }
const SHADOW_OPACITY = .48
const HALF = .5
const LIFT = { brick: 3.4, beacon: 2.3, truck: 3.3, boom: 9.1, cab: 4.2 }

const SKYLINE = [
  { height: 20, beacon: true, layers: [
    { x: -36, y: -30, w: 33, h: 39, color: '#cf5247' },
    { x: -33, y: -27, w: 25, h: 31, color: '#f27053' },
    { x: -30, y: -23, w: 18, h: 22, color: '#ffc25d' },
    { x: -27, y: -20, w: 12, h: 15, color: '#eb6555' },
  ] },
  { height: 16, beacon: true, layers: [
    { x: 4, y: -28, w: 29, h: 35, color: '#256ca3' },
    { x: 8, y: -25, w: 22, h: 27, color: '#52b9d0' },
    { x: 10, y: -21, w: 16, h: 18, color: '#e5deba' },
  ] },
  { height: 6, layers: [
    { x: -21, y: 10, w: 35, h: 13, color: '#dcad42' },
    { x: -16, y: 12, w: 26, h: 7, color: '#eccc68' },
  ] },
] as const satisfies readonly Tower[]

const FIREHOUSE = [
  { height: 10, layers: [
    { x: -36, y: -24, w: 60, h: 44, color: '#ac433b' },
    { x: -34, y: -22, w: 56, h: 36, color: '#e2644c' },
    { x: -31, y: -19, w: 50, h: 28, color: '#d45344' },
  ] },
  { height: 18, beacon: true, layers: [
    { x: 20, y: -29, w: 16, h: 47, color: '#b95040' },
    { x: 22, y: -26, w: 12, h: 40, color: '#fb8957' },
    { x: 23, y: -21, w: 10, h: 22, color: '#eaa955' },
  ] },
] as const satisfies readonly Tower[]

const WORKSITE = [
  { height: 8, layers: [
    { x: -35, y: -28, w: 40, h: 45, color: '#b77a4b' },
    { x: -32, y: -25, w: 34, h: 39, color: '#d9a568' },
    { x: -29, y: -22, w: 30, h: 15, color: '#e0bc86' },
  ] },
  { height: 9, layers: [
    { x: 26, y: 2, w: 11, h: 21, color: '#277da0' },
    { x: 27, y: 4, w: 9, h: 16, color: '#53b5bb' },
  ] },
] as const satisfies readonly Tower[]

const GATEHOUSE = [
  { height: 20, beacon: true, layers: [
    { x: -19, y: -33, w: 37, h: 27, color: '#397e9b' },
    { x: -16, y: -30, w: 31, h: 21, color: '#eff1c9' },
    { x: -11, y: -27, w: 21, h: 15, color: '#5fb4bf' },
    { x: -6, y: -25, w: 11, h: 11, color: '#7fd0cb' },
  ] },
  { height: 13, layers: [
    { x: -37, y: -7, w: 21, h: 31, color: '#8662af' },
    { x: -34, y: -4, w: 15, h: 26, color: '#b48ac5' },
  ] },
  { height: 14, layers: [
    { x: 16, y: -7, w: 21, h: 31, color: '#8b60ae' },
    { x: 19, y: -4, w: 15, h: 26, color: '#bf93d5' },
  ] },
  { height: 16, layers: [
    { x: -28, y: 3, w: 55, h: 9, color: '#edae49' },
    { x: -27, y: 5, w: 53, h: 5, color: '#ffce61' },
  ] },
] as const satisfies readonly Tower[]

export const DISTRICTS = [SKYLINE, FIREHOUSE, WORKSITE, GATEHOUSE]

function plastic(ctx: CanvasRenderingContext2D, layer: BrickLayer, night: boolean, elevation = 0): void {
  const { x, y, w, h, color } = layer
  const top = { x: x + w * HALF, y: y + h * HALF, rx: w * HALF, ry: h * HALF }
  ctx.fillStyle = flatArtColor(EDGE.shade, night)
  ctx.fillRect(x, y + EDGE.thickness, w + EDGE.bevel, h)
  ctx.fillStyle = reliefFill(ctx, top, { albedo: color, finish: 'skin' }, night)
  if (elevation > 0) raisedCutout(ctx, elevation, night, () => ctx.fillRect(x, y, w, h))
  else ctx.fillRect(x, y, w, h)
  ctx.fillStyle = flatArtColor(EDGE.shine, night)
  ctx.globalAlpha = .32
  ctx.fillRect(x, y, w, EDGE.bevel)
  ctx.fillRect(x, y, EDGE.bevel, h)
  ctx.globalAlpha = 1
}

function studGrid(ctx: CanvasRenderingContext2D, brick: BrickLayer, shape: typeof BRICK_STUD, night: boolean): void {
  const { pitch, radius, inset } = shape
  const countX = Math.floor((brick.w - inset - inset) / pitch)
  const countY = Math.floor((brick.h - inset - inset) / pitch)
  const startX = brick.x + (brick.w - countX * pitch) * HALF
  const startY = brick.y + (brick.h - countY * pitch) * HALF
  const sample = { x: 0, y: 0, rx: radius, ry: radius }
  const paint = reliefFill(ctx, sample, { albedo: brick.color, finish: 'skin' }, night)
  const shade = night ? 'rgba(1,12,19,.53)' : 'rgba(28,43,27,.35)'
  for (let row = 0; row <= countY; row++) {
    for (let column = 0; column <= countX; column++) {
      ctx.save()
      ctx.translate(startX + column * pitch, startY + row * pitch)
      fillArtEllipse(ctx, { ...sample, x: EDGE.bevel * HALF, y: EDGE.bevel * HALF }, shade)
      fillArtEllipse(ctx, sample, paint)
      ctx.restore()
    }
  }
}

function drawStreet(ctx: CanvasRenderingContext2D, night: boolean): void {
  plastic(ctx, STREET, night)
  ctx.fillStyle = flatArtColor('#ffe5ad', night)
  const { start, y, w, h, pitch, end } = STREET_MARK
  for (let x = start; x + w <= end; x += pitch) ctx.fillRect(x, y, w, h)
}

const BEACON = { ring: 2.7, center: 1.45, halo: 8, fade: .35, housing: 4.1 }

function beacon(ctx: CanvasRenderingContext2D, layer: BrickLayer, night: boolean): void {
  const x = layer.x + layer.w * HALF
  const y = layer.y + layer.h * HALF
  const housing = { x, y, rx: BEACON.housing, ry: BEACON.housing }
  const metal = reliefFill(ctx, housing, { albedo: '#976f59', finish: 'stone' }, night)
  raisedCutout(ctx, LIFT.beacon, night, () => fillArtEllipse(ctx, housing, metal))
  if (night) {
    const light = ctx.createRadialGradient(x, y, BEACON.center, x, y, BEACON.halo)
    light.addColorStop(0, 'rgba(255,124,51,.66)')
    light.addColorStop(BEACON.fade, 'rgba(236,76,34,.35)')
    light.addColorStop(1, 'rgba(229,73,31,0)')
    fillArtEllipse(ctx, { x, y, rx: BEACON.halo, ry: BEACON.halo }, light)
  }
  fillArtEllipse(ctx, { x, y, rx: BEACON.ring, ry: BEACON.ring }, flatArtColor('#712244', night))
  fillArtEllipse(ctx, { x, y, rx: BEACON.center, ry: BEACON.center }, night ? '#ffe6a3' : '#ff765c')
}

function drawTower(ctx: CanvasRenderingContext2D, tower: Tower, night: boolean): void {
  for (const [index, layer] of tower.layers.entries()) {
    plastic(ctx, layer, night, index === 0 ? tower.height : LIFT.brick)
    studGrid(ctx, layer, BRICK_STUD, night)
  }
  const top = tower.layers.at(-1)
  if (tower.beacon && top) beacon(ctx, top, night)
}

const FIRE_BAYS = { start: -32, end: 4, pitch: 18 }
const FIRE_DOOR = { y: 10, w: 14, h: 9, step: 2.5, inset: 1 }
const FIRE_TRUCK = { x: -17, y: 28, w: 26, h: 9, color: '#e9473c' }
const TRUCK_WINDOWS = { x: 1, y: 29, w: 4, h: 7 }
const TRUCK_LADDER = { x: -14, y: 29, w: 14, h: 1, lower: 6, rungs: 3 }

function drawFirehouse(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { y, w, h, step, inset } = FIRE_DOOR
  for (let x = FIRE_BAYS.start; x <= FIRE_BAYS.end; x += FIRE_BAYS.pitch) {
    ctx.fillStyle = flatArtColor('#702d38', night)
    ctx.fillRect(x, y, w, h)
    ctx.fillStyle = night ? '#e19762' : '#ffbe71'
    for (let slat = y + step; slat < y + h; slat += step) ctx.fillRect(x + inset, slat, w - inset - inset, 1)
  }
  plastic(ctx, FIRE_TRUCK, night, LIFT.truck)
  ctx.fillStyle = flatArtColor('#9ed2dd', night)
  ctx.fillRect(TRUCK_WINDOWS.x, TRUCK_WINDOWS.y, TRUCK_WINDOWS.w, TRUCK_WINDOWS.h)
  const ladder = TRUCK_LADDER
  ctx.fillStyle = flatArtColor('#fff1ba', night)
  ctx.fillRect(ladder.x, ladder.y, ladder.w, ladder.h)
  ctx.fillRect(ladder.x, ladder.y + ladder.lower, ladder.w, ladder.h)
  for (let x = ladder.x; x < ladder.x + ladder.w; x += ladder.rungs) ctx.fillRect(x, ladder.y, ladder.h, ladder.lower)
}

export const CRANE = { x: 16, y: -17, angle: -.54, radius: 9 }
const BOOM = { end: -37, y: -4, w: 48, h: 8, color: '#f1ba48' }
const BOOM_WEB = { y: 2.6, width: 2.4, gleam: .65, pitch: 6, start: -37, end: 11 }
const CRANE_CAB = { x: -5, y: -8, w: 11, h: 11, color: '#de9546' }

function drawCraneBoom(ctx: CanvasRenderingContext2D, night: boolean): void {
  const web = new Path2D()
  web.rect(BOOM.end, BOOM.y + BOOM_WEB.width * HALF, BOOM.w, BOOM.h - BOOM_WEB.width)
  for (let i = BOOM_WEB.start; i < BOOM_WEB.end; i += BOOM_WEB.pitch) {
    web.moveTo(i, BOOM_WEB.y)
    web.lineTo(i + BOOM_WEB.pitch * HALF, -BOOM_WEB.y)
    web.lineTo(i + BOOM_WEB.pitch, BOOM_WEB.y)
  }
  ctx.strokeStyle = flatArtColor(BOOM.color, night)
  ctx.lineWidth = BOOM_WEB.width
  ctx.lineJoin = 'round'
  raisedCutout(ctx, LIFT.boom, night, () => ctx.stroke(web))
  ctx.strokeStyle = flatArtColor('#ffe7a1', night)
  ctx.lineWidth = BOOM_WEB.gleam
  ctx.stroke(web)
}

function drawCrane(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { x, y, radius, angle } = CRANE
  const bearing = { x, y, rx: radius, ry: radius }
  fillArtEllipse(ctx, bearing, reliefFill(ctx, bearing, { albedo: '#665e51', finish: 'stone' }, night))
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  drawMiniArm(ctx, night)
  ctx.restore()
}

const FIREHOUSE_VARIANT = 1
export const WORKSITE_VARIANT = 2

export function drawBrickCity(ctx: CanvasRenderingContext2D, variant: number, night: boolean, moving = false): void {
  const district = DISTRICTS[variant] ?? SKYLINE
  ctx.save()
  softArtShadow(ctx, PLATE_SHADOW, night, SHADOW_OPACITY)
  plastic(ctx, PLATE, night)
  studGrid(ctx, PLATE, GREEN_STUD, night)
  drawStreet(ctx, night)
  for (const tower of district) drawTower(ctx, tower, night)
  if (variant === FIREHOUSE_VARIANT) drawFirehouse(ctx, night)
  if (variant === WORKSITE_VARIANT && !moving) drawCrane(ctx, night)
  if (variant === WORKSITE_VARIANT && moving) {
    const { x, y, radius } = CRANE
    fillArtEllipse(ctx, { x, y, rx: radius, ry: radius }, flatArtColor('#74604b', night))
  }
  ctx.restore()
}

export function drawMiniArm(ctx: CanvasRenderingContext2D, night: boolean): void {
  drawCraneBoom(ctx, night)
  plastic(ctx, CRANE_CAB, night, LIFT.cab)
  beacon(ctx, CRANE_CAB, night)
}

export function drawBrickCap(ctx: CanvasRenderingContext2D, tower: Tower, night: boolean): void {
  const layer = tower.layers[tower.layers.length - 1] ?? tower.layers[0]
  plastic(ctx, layer, night)
  studGrid(ctx, layer, BRICK_STUD, night)
  if (tower.beacon) beacon(ctx, layer, night)
}
