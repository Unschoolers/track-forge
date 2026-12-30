import { TAU } from '@/domain/config'
import { drawRoofCell } from '../districtArt'
import { DISTRICT_FINISHES } from '../districtCatalog'
import { drawTowerNeon } from '../districtNeon'
import { districtRoof } from '../districtSheet'
import { createArtCanvas } from '../meadowBitmapArt'
import type { ZoneItem } from '../zoneItem'
import { drawDistrictDetails } from './districtDetails'

type Context = CanvasRenderingContext2D
export interface TowerFrame { u: number; v: number; w: number; h: number }
export interface TowerSheet {
  canvas: HTMLCanvasElement
  frame: (key: number) => TowerFrame
}

const HALF = .5
const CELL = 136
const GUTTER = 2
export const PANEL = CELL - GUTTER - GUTTER
export const ROOF_SPAN = 84
export const MATERIALS = -10
export const WALL = { width: 128, height: 40, shade: 44 }
export const ROTOR = { x: 20, y: 108, radius: 16 }
export const BEACON = { x: 72, y: 108, radius: 23 }
const CURTAIN = { step: 8, pane: 6, left: 1, top: 3, row: 7, glass: 4, sill: 1, footing: 3 }
const WINDOW = { block: 23, shaft: 17, floor: 13, stride: 19, warm: 4, lit: 9 }
const HALO = { lens: .12, falloff: .32 }
const WALL_PAINT = {
  day: { metal: '#354752', seam: '#abb3ab' }, shade: { metal: '#22303c', seam: '#697478' },
  night: { metal: '#0c1427', seam: '#27334c' },
}
const EVENING = {
  shadow: { warm: '#bf865b', cool: '#4e8ca8', unlit: '#152540' },
  bright: { warm: '#ffce82', cool: '#8bd9e7', unlit: '#213f62' },
}
const BLADES = { count: 5, bore: 3, from: .18, to: .58, reach: 13, width: .86 }

export function roofKey({ variant, finish = 0 }: ZoneItem): number {
  return variant * DISTRICT_FINISHES + finish
}

export function crownKey(variant: number): number {
  return -1 - variant
}

function glazing(x: number, y: number, night: boolean, shade: boolean): string {
  const { block, shaft, floor, stride, warm, lit } = WINDOW
  const bay = (x * shaft + y * floor + Math.floor(x * y / block)) % stride
  if (night) {
    const panes = shade ? EVENING.shadow : EVENING.bright
    if (bay < warm) return panes.warm
    return bay < lit ? panes.cool : panes.unlit
  }
  if (shade) return bay < warm ? '#465f68' : '#374956'
  return bay < lit ? '#6897a4' : '#8db5bd'
}

/** Two exposures of the same curtain wall, shared by all eight silhouettes. */
function glassWall(ctx: Context, y: number, night: boolean): void {
  const shade = y !== 0
  const paint = night ? WALL_PAINT.night : shade ? WALL_PAINT.shade : WALL_PAINT.day
  const { width, height } = WALL
  const { step, pane, left, top, row, glass, sill, footing } = CURTAIN
  ctx.fillStyle = paint.metal
  ctx.fillRect(0, y, width, height)
  for (let floor = top; floor < height - footing; floor += row) {
    ctx.fillStyle = paint.seam
    ctx.fillRect(0, y + floor - sill, width, sill)
    for (let x = left; x < width; x += step) {
      ctx.fillStyle = glazing(x, floor, night, shade)
      ctx.fillRect(x, y + floor, pane, glass)
    }
  }
  ctx.fillStyle = night ? '#3e5b70' : '#c7bba0'
  ctx.fillRect(0, y, width, sill)
}

function fittings(ctx: Context, night: boolean): void {
  glassWall(ctx, 0, night)
  glassWall(ctx, WALL.shade, night)
  const { x, y, radius } = BEACON
  const glow = ctx.createRadialGradient(x, y, 0, x, y, radius)
  glow.addColorStop(0, '#fff9dc')
  glow.addColorStop(HALO.lens, '#ff7154')
  glow.addColorStop(HALO.falloff, '#ff34208e')
  glow.addColorStop(1, '#ff270000')
  ctx.fillStyle = glow
  ctx.fillRect(x - radius, y - radius, radius + radius, radius + radius)
  const { count, bore, from, to, reach, width } = BLADES
  ctx.translate(ROTOR.x, ROTOR.y)
  ctx.fillStyle = night ? '#0d1724' : '#202a30'
  ctx.beginPath()
  ctx.arc(0, 0, reach + 1, 0, TAU)
  ctx.fill()
  ctx.fillStyle = night ? '#66829a' : '#adbdbe'
  for (let blade = 0; blade < count; blade++) {
    ctx.rotate(TAU / count)
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.arc(0, 0, reach, from, to)
    ctx.lineTo(0, bore * width)
    ctx.fill()
  }
  ctx.fillStyle = night ? '#dfa86c' : '#e3c687'
  ctx.beginPath()
  ctx.arc(0, 0, bore, 0, TAU)
  ctx.fill()
}

function paint(ctx: Context, key: number, night: boolean): void {
  if (key === MATERIALS) {
    fittings(ctx, night)
    return
  }
  const variant = key < 0 ? -key - 1 : Math.floor(key / DISTRICT_FINISHES)
  const roof = districtRoof('downtown-block', variant)
  const scale = PANEL / ROOF_SPAN
  ctx.translate(PANEL * HALF, PANEL * HALF)
  ctx.scale(scale, scale)
  ctx.translate(-roof.x, -roof.y)
  if (key < 0) {
    drawDistrictDetails(ctx, 'downtown-block', roof, { finish: 0, night, layer: 'complete' })
    return
  }
  const finish = key % DISTRICT_FINISHES
  drawRoofCell(ctx, 'downtown-block', roof, night, finish)
  if (night) drawTowerNeon(ctx, variant, finish)
}

/** Pack only used finishes. The crown is finish-independent. At most 8 × 8
 * cells with extruded walls, glass, fans and beacon in a single texture. */
export function* towerAtlas(items: readonly ZoneItem[], night: boolean): Generator<void, TowerSheet> {
  const keys = new Set<number>([MATERIALS])
  for (const item of items) {
    keys.add(roofKey(item))
    keys.add(crownKey(item.variant))
  }
  const columns = Math.ceil(Math.sqrt(keys.size))
  const w = columns * CELL, h = Math.ceil(keys.size / columns) * CELL
  const { canvas, context } = createArtCanvas(w, h)
  const frames = new Map<number, TowerFrame>()
  for (const key of keys) {
    const x = frames.size % columns * CELL + GUTTER
    const y = Math.floor(frames.size / columns) * CELL + GUTTER
    context.save()
    context.translate(x, y)
    context.beginPath()
    context.rect(0, 0, PANEL, PANEL)
    context.clip()
    paint(context, key, night)
    context.restore()
    frames.set(key, { u: x / w, v: y / h, w: PANEL / w, h: PANEL / h })
    yield
  }
  return { canvas, frame(key) {
    const frame = frames.get(key)
    if (!frame) throw new Error('Missing Downtown texture')
    return frame
  } }
}
