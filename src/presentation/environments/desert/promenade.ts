import { createArtCanvas } from '../meadowBitmapArt'
import type { Vector2 } from '@/domain/model'
import { ZONE_CELL_SIZE, type ZoneCell } from '@/domain/track/sceneryZones'
import type { ZoneCellIndex } from '@/domain/track/zoneCellIndex'
import { smoothMaterialWeight } from '../roadSurfaceBlend'
import { desertSheet } from '../sceneryBitmapArt'
import { DOWNTOWN_WALK_WIDTH } from '../streetFrontages'
import { DESERT_FEATURES } from './catalog'
import { glow } from './lights'
import { DESERT_SHEETS } from './sheets'

const PAVING = { overlap: .8, border: 2.5, inner: 5.5, inlay: .85, period: 28, stud: 7 }
const LIGHT = { reach: 18, interval: 99, lens: 2.1, core: 1.2, base: 3, planter: 8 }
const PALM = { width: 29, half: 14.5 }
const ACCENTS = ['#1bdbff', '#ff368d', '#ffa73e', '#a275ff'] as const
const TAPER_REACH = ZONE_CELL_SIZE
const AXIS_EPSILON = 1e-8
type CrossSection = { center: Vector2, normal: Vector2 }

function probe({ center, normal }: CrossSection, offset: number): Vector2 {
  return { x: center.x + offset * normal.x, y: center.y + offset * normal.y }
}

export function insidePromenade(index: ZoneCellIndex, section: CrossSection, offsets: readonly number[]): boolean {
  return offsets.some(offset => {
    const { x, y } = probe(section, offset)
    return index.kindAt(Math.floor(x / ZONE_CELL_SIZE), Math.floor(y / ZONE_CELL_SIZE)) === 'desert-strip'
  })
}

function axisSpan(point: number, direction: number, cell: number): readonly [number, number] {
  const start = cell * ZONE_CELL_SIZE
  const end = start + ZONE_CELL_SIZE
  if (Math.abs(direction) < AXIS_EPSILON) {
    return point >= start && point < end ? [-Infinity, Infinity] : [Infinity, -Infinity]
  }
  const a = (start - point) / direction
  const b = (end - point) / direction
  return [Math.min(a, b), Math.max(a, b)]
}

/** Nearest point inside a painted cell along the road at this lateral probe. */
function longitudinalDistance(point: Vector2, tangent: Vector2, cell: ZoneCell): number {
  const [ax, bx] = axisSpan(point.x, tangent.x, cell.x)
  const [ay, by] = axisSpan(point.y, tangent.y, cell.y)
  const start = Math.max(ax, ay)
  const end = Math.min(bx, by)
  return start <= end ? Math.max(start, -end, 0) : Infinity
}

function nearProbes(index: ZoneCellIndex, section: CrossSection, offsets: readonly number[]) {
  const first = probe(section, Math.min(...offsets))
  const last = probe(section, Math.max(...offsets))
  return index.inBounds({
    left: Math.min(first.x, last.x) - TAPER_REACH, right: Math.max(first.x, last.x) + TAPER_REACH,
    top: Math.min(first.y, last.y) - TAPER_REACH, bottom: Math.max(first.y, last.y) + TAPER_REACH,
  })
}

/** Keep the painted width and taper through one cell along the same side of the road. */
export function promenadeCoverage(index: ZoneCellIndex, section: CrossSection, offsets: readonly number[]): number {
  if (insidePromenade(index, section, offsets)) return 1
  const { x, y } = section.normal
  const length = Math.hypot(x, y)
  if (!length) return 0
  const tangent = { x: -y / length, y: x / length }
  let closest = TAPER_REACH
  for (const cell of nearProbes(index, section, offsets)) {
    if (cell.kind !== 'desert-strip') continue
    for (const offset of offsets) closest = Math.min(closest, longitudinalDistance(probe(section, offset), tangent, cell))
  }
  return smoothMaterialWeight(1 - closest / TAPER_REACH)
}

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

export function promenadeLightColor(distance: number): string {
  return ACCENTS[Math.floor(distance / LIGHT.interval) % ACCENTS.length] ?? ACCENTS[0]
}

// Painted in road tiles, including the light spill. No live light objects.
export function promenadeFixture(ctx: Context, at: Vector2, kind: 'neon' | 'palm', distance: number, night: boolean): void {
  const index = Math.floor(distance / LIGHT.interval)
  ctx.save()
  ctx.translate(at.x, at.y)
  if (kind === 'palm') planter(ctx, index, night)
  else {
    const color = promenadeLightColor(distance)
    if (night) glow(ctx, 0, 0, LIGHT.reach, color)
    square(ctx, LIGHT.base, '#2d2135')
    square(ctx, LIGHT.lens, night ? color : '#bd8352')
    square(ctx, LIGHT.core, '#fff6c7')
  }
  ctx.restore()
}

// Overview sections span multiple road samples. Place details along the
// continuous centerline and cache one tiny stamp per fixture and color.
const PAIR = 2
const HALF = .5
const STEP = LIGHT.interval * HALF
const DIAMETER = LIGHT.reach + LIGHT.reach
const CENTER = { x: LIGHT.reach, y: LIGHT.reach }
type Edge = readonly [Vector2, Vector2, Vector2, Vector2]

export function overviewPromenade(night: boolean) {
  const stamps = new Map<number, HTMLCanvasElement>()
  function stamp(ordinal: number) {
    const key = ordinal % (DESERT_FEATURES.palm.count * PAIR)
    const cached = stamps.get(key)
    if (cached) return cached
    const { canvas, context } = createArtCanvas(DIAMETER)
    promenadeFixture(context, CENTER, key % PAIR === 0 ? 'neon' : 'palm', key * STEP, night)
    stamps.set(key, canvas)
    return canvas
  }
  return (start: number, end: number, [a, b, c, d]: Edge, litAt?: (fraction: number) => boolean) => {
    const fixtures = []
    for (let i = Math.ceil(start / STEP); i * STEP < end; i++) {
      const t = (i * STEP - start) / (end - start)
      if (litAt && !litAt(t)) continue
      fixtures.push({
        image: stamp(i),
        x: ((a.x + d.x) * (1 - t) + (b.x + c.x) * t) * HALF - LIGHT.reach,
        y: ((a.y + d.y) * (1 - t) + (b.y + c.y) * t) * HALF - LIGHT.reach,
      })
    }
    return fixtures
  }
}
