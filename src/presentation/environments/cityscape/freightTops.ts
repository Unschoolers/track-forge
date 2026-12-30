import { TAU } from '@/domain/config'
import { raisedCutout } from '../raisedCutout'
import { drawRoofLantern, type Lantern } from '../roofGlazing'
import { drawCargoStacks } from './containers'

type Context = CanvasRenderingContext2D
interface Rim { x: number; y: number; r: number }

// Register against the original 192 px freight cells. Keep the yard lanes,
// winch cables and the gap between the two parked trucks open.
const WAREHOUSE = [{ y: 61 }, { y: 90 }, { y: 118 }]
const CONDENSERS = [{ x: 49 }, { x: 69 }, { x: 89 }]
const SILOS = [{ x: 40 }, { x: 98 }, { x: 155 }]
const ROWS = [{ y: 57 }, { y: 128 }]
const LIGHTS: Partial<Record<number, Lantern[]>> = {
  1: WAREHOUSE.map(({ y }) => ({ x: 32, y, w: 80, h: 12 })),
  4: [{ x: 91, y: 56, w: 21, h: 12, metal: 'brass' }],
  7: [{ x: 117, y: 70, w: 23, h: 33 }],
  8: [{ x: 28, y: 32, w: 42, h: 16 }],
  9: [{ x: 55, y: 135, w: 19, h: 11 }, { x: 115, y: 135, w: 19, h: 11 }],
}
const RIMS: Partial<Record<number, Rim[]>> = {
  3: [{ x: 37, y: 57, r: 9 }, { x: 131, y: 82, r: 14 }],
  5: CONDENSERS.map(({ x }) => ({ x, y: 49, r: 8 })),
  6: ROWS.flatMap(({ y }) => SILOS.map(({ x }) => ({ x, y, r: 8 }))),
  10: [{ x: 66, y: 34, r: 16 }, { x: 119, y: 34, r: 16 }],
}
const STEEL = { height: 10, flange: 3.2, lip: 1.3, shine: .56, sweep: .89 }

function drawRim(ctx: Context, { x, y, r }: Rim, night: boolean): void {
  const { height, flange, lip, shine, sweep } = STEEL
  ctx.beginPath()
  ctx.ellipse(x, y, r, r, 0, 0, TAU)
  ctx.lineWidth = flange
  ctx.strokeStyle = night ? '#493337' : '#673927'
  raisedCutout(ctx, height, night, () => ctx.stroke())
  ctx.lineWidth = lip
  ctx.strokeStyle = night ? '#a87c5b' : '#efbc73'
  ctx.stroke()
  ctx.beginPath()
  ctx.ellipse(x, y, r, r, 0, TAU * shine, TAU * sweep)
  ctx.strokeStyle = night ? '#73d0ec' : '#fff3d4'
  ctx.stroke()
}

export function drawFreightTops(ctx: Context, cell: number, night: boolean): void {
  drawCargoStacks(ctx, cell, night)
  for (const light of LIGHTS[cell] ?? []) drawRoofLantern(ctx, light, night)
  for (const rim of RIMS[cell] ?? []) drawRim(ctx, rim, night)
}
