import type { Vector2 } from '@/domain/model'
import { desertSheet } from '../sceneryBitmapArt'
import { DOWNTOWN_WALK_WIDTH } from '../streetFrontages'
import { DESERT_FEATURES } from './catalog'
import { glow } from './lights'
import { DESERT_SHEETS } from './sheets'

const PAVING = { overlap: .8, border: 2.5, inner: 5.5, inlay: .85, period: 28, stud: 7 }
const LIGHT = { reach: 18, interval: 99, lens: 2.1, core: 1.2, base: 3, planter: 8 }
const PALM = { width: 29, half: 14.5 }
const ACCENTS = ['#1bdbff', '#ff368d', '#ffa73e', '#a275ff'] as const
type Context = CanvasRenderingContext2D
type Band = (inner: number, outer: number, color: string) => void

export function paintPromenade(band: Band, distance: number, night: boolean, base: string): void {
  const { overlap, border, inner, inlay, period, stud } = PAVING
  const width = DOWNTOWN_WALK_WIDTH
  band(-overlap, width, base)
  band(0, border, night ? '#704564' : '#7a4755')
  band(border, inner, night ? '#32234b' : '#af6f66')
  band(inner, inner + inlay, night ? '#ffb665' : '#ffe1a1')
  band(width - border, width, night ? '#613864' : '#a65960')
  band(width - border, width - border + inlay, night ? '#df74bd' : '#ffe1a1')
  if (distance % period < stud) band(0, border, night ? '#ffefae' : '#edd5a2')
}

function square(ctx: Context, side: number, color: string): void {
  ctx.fillStyle = color
  ctx.fillRect(-side, -side, side + side, side + side)
}

function planter(ctx: Context, index: number, night: boolean): void {
  const { cell, columns } = DESERT_SHEETS.habitat
  const { offset, count } = DESERT_FEATURES.palm
  const slot = offset + index % count
  square(ctx, LIGHT.planter, night ? '#edb565' : '#f8e5b1')
  square(ctx, LIGHT.planter - 1, '#352148')
  if (night) glow(ctx, 0, 0, LIGHT.reach, '#27d8ad')
  ctx.drawImage(desertSheet('habitat'), slot % columns * cell, Math.floor(slot / columns) * cell, cell, cell,
    -PALM.half, -PALM.half, PALM.width, PALM.width)
}

// Painted in road tiles, including the light spill. No live light objects.
export function promenadeFixture(ctx: Context, at: Vector2, kind: 'neon' | 'palm', distance: number, night: boolean): void {
  const index = Math.floor(distance / LIGHT.interval)
  ctx.save()
  ctx.translate(at.x, at.y)
  if (kind === 'palm') planter(ctx, index, night)
  else {
    const color = ACCENTS[index % ACCENTS.length] ?? ACCENTS[0]
    if (night) glow(ctx, 0, 0, LIGHT.reach, color)
    square(ctx, LIGHT.base, '#2d2135')
    square(ctx, LIGHT.lens, night ? color : '#bd8352')
    square(ctx, LIGHT.core, '#fff6c7')
  }
  ctx.restore()
}
