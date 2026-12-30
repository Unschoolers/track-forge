import { drawTowerRoofs } from './towerRoofs'
import { drawHouseRoofs } from './houseRoofs'
import { drawFreightTops } from './freightTops'
import { DISTRICT_CELL, type DistrictFeature } from '../districtCatalog'
import type { districtRoof } from '../districtSheet'
import { raisedCutout } from '../raisedCutout'

type Roof = ReturnType<typeof districtRoof>
interface Rect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
interface Point { readonly x: number; readonly y: number }
interface Festoon {
  readonly left: number; readonly right: number; readonly y: number
  readonly sag: number; readonly post: number; readonly bulbs: number
}

const HALF = .5
const SEAM = 1.5
const FLUE_HEIGHT = 8
const HOUSING_HEIGHT = 10
const BRIDGE_HEIGHT = 5
const PIPE_HEIGHT = 7
const CLOTH_HEIGHT = 14

// Coordinates use the district cell's pixel grid so fittings stay attached
// when a lot turns or an Old Town house uses the smaller driveway footprint.
const FLUE = { width: 13, height: 8, lip: 2.2, bore: 3, step: 6 }
const FLUES: Partial<Record<number, readonly Point[]>> = {
  0: [{ x: 34, y: 76 }, { x: 153, y: 77 }],
  1: [{ x: 101, y: 17 }],
  3: [{ x: 51, y: 61 }],
  4: [{ x: 109, y: 18 }],
  5: [{ x: 57, y: 19 }],
  6: [{ x: 68, y: 139 }],
  7: [{ x: 155, y: 19 }, { x: 27, y: 134 }],
  8: [{ x: 117, y: 18 }, { x: 130, y: 18 }],
  9: [{ x: 41, y: 55 }, { x: 143, y: 55 }],
  11: [{ x: 103, y: 34 }],
}
const COURTYARD_LIGHTS: Partial<Record<number, Festoon>> = {
  4: { left: 73, right: 121, y: 122, sag: 6, post: 3.5, bulbs: 6 },
  5: { left: 113, right: 160, y: 54, sag: 7, post: 3.5, bulbs: 6 },
  10: { left: 97, right: 163, y: 78, sag: 8, post: 3.5, bulbs: 8 },
}

const AIR_HANDLERS: Partial<Record<number, readonly Rect[]>> = {
  0: [{ x: 27, y: 50, width: 11, height: 31 }, { x: 153, y: 116, width: 10, height: 25 }],
  1: [{ x: 76, y: 32, width: 37, height: 9 }, { x: 76, y: 142, width: 37, height: 9 }],
  2: [{ x: 28, y: 144, width: 29, height: 11 }],
  3: [{ x: 17, y: 30, width: 13, height: 38 }],
  4: [{ x: 75, y: 146, width: 42, height: 10 }],
  5: [{ x: 55, y: 23, width: 9, height: 21 }, { x: 116, y: 117, width: 11, height: 28 }],
  6: [{ x: 52, y: 43, width: 13, height: 21 }],
  7: [{ x: 34, y: 133, width: 17, height: 9 }, { x: 140, y: 116, width: 18, height: 9 }],
}
const LOUVER = { inset: 3, pitch: 4, cap: 2.5, latch: 2 }
const BRIDGE = {
  cell: 5,
  crossbars: [{ x: 76, y: 75, width: 36, height: 2.5 }, { x: 76, y: 92, width: 36, height: 2.5 }],
  spine: { x: 92, y: 75, width: 2, height: 20 },
}

const PIPE = { shadow: 5.4, body: 3.9, lit: 1.15, collar: 5.8, collarLip: 1.4 }
const FREIGHT_PIPES: Partial<Record<number, readonly Point[]>> = {
  0: [{ x: 17, y: 57 }, { x: 17, y: 139 }, { x: 22, y: 146 }],
  1: [{ x: 118, y: 40 }, { x: 128, y: 40 }, { x: 128, y: 132 }, { x: 113, y: 145 }],
  3: [{ x: 26, y: 117 }, { x: 26, y: 105 }, { x: 54, y: 105 }, { x: 61, y: 114 }],
  4: [{ x: 52, y: 91 }, { x: 52, y: 140 }, { x: 69, y: 160 }],
  5: [{ x: 32, y: 80 }, { x: 32, y: 68 }, { x: 108, y: 68 }, { x: 108, y: 52 }],
  6: [{ x: 43, y: 94 }, { x: 43, y: 102 }, { x: 146, y: 102 }, { x: 146, y: 94 }],
  7: [{ x: 130, y: 72 }, { x: 158, y: 72 }, { x: 158, y: 119 }, { x: 130, y: 119 }],
  8: [{ x: 25, y: 77 }, { x: 96, y: 77 }, { x: 96, y: 103 }],
  10: [{ x: 35, y: 88 }, { x: 34, y: 121 }, { x: 82, y: 121 }, { x: 82, y: 130 }],
  11: [{ x: 30, y: 81 }, { x: 30, y: 106 }, { x: 84, y: 106 }],
}

function fill(ctx: CanvasRenderingContext2D, { x, y, width, height }: Rect, paint: string): void {
  ctx.fillStyle = paint
  ctx.fillRect(x, y, width, height)
}

function flueCap(ctx: CanvasRenderingContext2D, { x, y }: Point, night: boolean): void {
  const { width, height, lip, bore, step } = FLUE
  const left = x - width * HALF
  raisedCutout(ctx, FLUE_HEIGHT, night, () => {
    fill(ctx, { x: left, y, width, height }, night ? '#674039' : '#a36246')
  })
  fill(ctx, { x: left, y, width, height: lip }, night ? '#9a6a51' : '#e4ac7f')
  ctx.fillStyle = '#2c2424'
  for (const offset of [0, step]) ctx.fillRect(left + lip + offset, y + lip, bore, bore)
}

function courtyardLine(ctx: CanvasRenderingContext2D, line: Festoon, night: boolean): void {
  const { left, right, y, sag, post, bulbs } = line
  const span = right - left
  ctx.fillStyle = night ? '#7a6054' : '#c3a777'
  for (const x of [left, right]) ctx.fillRect(x - post * HALF, y - post * HALF, post, post)
  ctx.strokeStyle = night ? '#ada48e' : '#40362c'
  ctx.lineWidth = SEAM
  ctx.beginPath()
  ctx.moveTo(left, y)
  ctx.quadraticCurveTo(left + span * HALF, y + sag + sag, right, y)
  raisedCutout(ctx, CLOTH_HEIGHT, night, () => ctx.stroke())
  ctx.fillStyle = night ? '#ffc574' : '#f4d29c'
  for (let index = 1; index < bulbs; index++) {
    const at = index / bulbs
    const offset = 1 - at - at
    const drop = sag * (1 - offset * offset)
    ctx.fillRect(left + span * at, y + drop, post * HALF, post + HALF)
  }
}

function town(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  for (const point of FLUES[variant] ?? []) flueCap(ctx, point, night)
  const line = COURTYARD_LIGHTS[variant]
  if (line) courtyardLine(ctx, line, night)
}

function roofVent(ctx: CanvasRenderingContext2D, vent: Rect, night: boolean): void {
  const { x, y, width, height } = vent
  const { inset, pitch, cap, latch } = LOUVER
  raisedCutout(ctx, HOUSING_HEIGHT, night, () => {
    fill(ctx, vent, night ? '#496470' : '#839e9d')
  })
  fill(ctx, { x, y, width, height: cap }, night ? '#9bb4b9' : '#d2d9cd')
  ctx.fillStyle = night ? '#162531' : '#3f5354'
  for (let slat = y + pitch; slat < y + height - latch; slat += pitch) {
    ctx.fillRect(x + inset, slat, width - inset - inset, SEAM)
  }
}

function downtown(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  drawTowerRoofs(ctx, variant, night)
  for (const handler of AIR_HANDLERS[variant] ?? []) roofVent(ctx, handler, night)
  if (variant !== BRIDGE.cell) return
  const paint = night ? '#789699' : '#b2c5b8'
  raisedCutout(ctx, BRIDGE_HEIGHT, night, () => {
    for (const bar of BRIDGE.crossbars) fill(ctx, bar, paint)
  })
  fill(ctx, BRIDGE.spine, paint)
}

function freight(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const points = FREIGHT_PIPES[variant]
  const first = points?.[0]
  if (!points || !first) return
  ctx.beginPath()
  ctx.moveTo(first.x, first.y)
  for (const point of points) ctx.lineTo(point.x, point.y)
  ctx.lineWidth = PIPE.shadow
  ctx.lineJoin = 'round'
  ctx.strokeStyle = night ? '#292e34' : '#414746'
  raisedCutout(ctx, PIPE_HEIGHT, night, () => ctx.stroke())
  ctx.lineWidth = PIPE.body
  ctx.strokeStyle = night ? '#826842' : '#ae8650'
  ctx.stroke()
  ctx.lineWidth = PIPE.lit
  ctx.strokeStyle = night ? '#b9a773' : '#ead09a'
  ctx.stroke()
  for (const { x, y } of points) {
    const left = x - PIPE.collar * HALF
    fill(ctx, { x: left, y: y - PIPE.collarLip, width: PIPE.collar, height: PIPE.collarLip + PIPE.collarLip },
      night ? '#747e7e' : '#b0b3a4')
  }
}

export function drawDistrictDetails(
  ctx: CanvasRenderingContext2D, feature: DistrictFeature, roof: Roof,
  options: { finish: number; night: boolean; layer: 'complete' | 'ground' | 'raised' },
): void {
  const { finish, night, layer } = options
  const { x, y, side, cell } = roof
  const scale = side / DISTRICT_CELL
  ctx.save()
  ctx.translate(x - side * HALF, y - side * HALF)
  ctx.scale(scale, scale)
  if (feature === 'old-town-block') {
    if (layer !== 'ground') drawHouseRoofs(ctx, cell, finish, night)
    if (layer !== 'raised') town(ctx, cell, night)
  } else if (feature === 'downtown-block') downtown(ctx, cell, night)
  else {
    if (layer !== 'raised') freight(ctx, cell, night)
    if (layer !== 'ground') drawFreightTops(ctx, cell, night)
  }
  ctx.restore()
}
