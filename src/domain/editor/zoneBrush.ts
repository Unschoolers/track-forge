import { clamp } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/model'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import {
  compareZoneCells, isZoneDensity, isZoneSeed, MAX_ZONE_CELLS, sameZoneStyle, ZONE_CELL_HALF_SIZE,
  ZONE_CELL_SIZE, ZONE_WORLD_LIMIT, zoneCellKey, zoneKindsForEnvironment, type SceneryZones, type ZoneCell, type ZoneKind,
} from '@/domain/track/sceneryZones'
import { zoneCellIndex, type ZoneCellIndex, type ZoneCellWindow, type ZoneWorldBounds } from '@/domain/track/zoneCellIndex'
import { ZonePaintDelta } from './zonePaintDelta'

export interface ZoneBrush {
  readonly kind: ZoneKind | 'erase'
  readonly radius: number
  readonly density: number
  readonly seed: number
}

export const DEFAULT_ZONE_BRUSH: ZoneBrush = { kind: 'forest', radius: 112, density: 80, seed: 0 }
const DEFAULT_CITY_ZONE_BRUSH: ZoneBrush = { ...DEFAULT_ZONE_BRUSH, kind: 'city-old-town' }
const DEFAULT_DESERT_ZONE_BRUSH: ZoneBrush = { ...DEFAULT_ZONE_BRUSH, kind: 'desert-canyon' }
const DEFAULT_ROOM_ZONE_BRUSH: ZoneBrush = { ...DEFAULT_ZONE_BRUSH, kind: 'kids-laundry' }
const ENVIRONMENT_ZONE_BRUSHES: Readonly<Record<TrackEnvironmentId, ZoneBrush>> = {
  grass: DEFAULT_ZONE_BRUSH,
  cityscape: DEFAULT_CITY_ZONE_BRUSH,
  desert: DEFAULT_DESERT_ZONE_BRUSH,
  'kids-room': DEFAULT_ROOM_ZONE_BRUSH,
}
const DEFAULT_ZONE_BRUSHES = Object.values(ENVIRONMENT_ZONE_BRUSHES)

export function zoneBrushForEnvironment(brush: ZoneBrush | undefined, environment: TrackEnvironmentId): ZoneBrush {
  const defaultBrush = ENVIRONMENT_ZONE_BRUSHES[environment]
  if (!brush || DEFAULT_ZONE_BRUSHES.includes(brush)) return defaultBrush
  if (brush.kind === 'erase' || zoneKindsForEnvironment(environment).includes(brush.kind)) return brush
  return { ...brush, kind: defaultBrush.kind }
}

type ZoneStyle = Pick<ZoneCell, 'kind' | 'density' | 'seed'>
type ZoneStrokeRejection = 'bounds' | 'capacity'

interface Sweep {
  readonly start: Vector2
  readonly dx: number
  readonly dy: number
  readonly radius: number
  readonly inverseLengthSquared: number
}

function zoneSweep(start: Vector2, end: Vector2, radius: number): Sweep {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const lengthSquared = dx * dx + dy * dy
  return { start, dx, dy, radius, inverseLengthSquared: lengthSquared ? 1 / lengthSquared : 0 }
}

function brushWithinBounds(position: Vector2, radius: number): boolean {
  return radius > 0 && Math.abs(position.x) + radius <= ZONE_WORLD_LIMIT &&
    Math.abs(position.y) + radius <= ZONE_WORLD_LIMIT
}

function coversCell(sweep: Sweep, x: number, y: number): boolean {
  const offsetX = x * ZONE_CELL_SIZE + ZONE_CELL_HALF_SIZE - sweep.start.x
  const offsetY = y * ZONE_CELL_SIZE + ZONE_CELL_HALF_SIZE - sweep.start.y
  const t = clamp((offsetX * sweep.dx + offsetY * sweep.dy) * sweep.inverseLengthSquared, 0, 1)
  const distanceX = offsetX - t * sweep.dx
  const distanceY = offsetY - t * sweep.dy
  return distanceX * distanceX + distanceY * distanceY <= sweep.radius * sweep.radius
}

function firstCell(edge: number): number {
  return Math.ceil((edge - ZONE_CELL_HALF_SIZE) / ZONE_CELL_SIZE) || 0
}

function lastCell(edge: number): number {
  return Math.floor((edge - ZONE_CELL_HALF_SIZE) / ZONE_CELL_SIZE)
}

function sweptRows(sweep: Sweep): readonly [number, number] {
  const endY = sweep.start.y + sweep.dy
  return [firstCell(Math.min(sweep.start.y, endY) - sweep.radius), lastCell(Math.max(sweep.start.y, endY) + sweep.radius)]
}

/** Consider only the part of the segment within one radius of this row. */
function sweptColumns(sweep: Sweep, row: number): readonly [number, number] {
  const offset = row * ZONE_CELL_SIZE + ZONE_CELL_HALF_SIZE - sweep.start.y
  const from = sweep.dy ? clamp((offset - sweep.radius) / sweep.dy, 0, 1) : 0
  const to = sweep.dy ? clamp((offset + sweep.radius) / sweep.dy, 0, 1) : 1
  const a = sweep.start.x + sweep.dx * from
  const b = sweep.start.x + sweep.dx * to
  return [firstCell(Math.min(a, b) - sweep.radius), lastCell(Math.max(a, b) + sweep.radius)]
}

export class ZoneStroke implements ZoneCellWindow {
  private readonly base: ZoneCellIndex
  private readonly painted = new ZonePaintDelta()
  private readonly replaced = new Set<ZoneCell>()
  private newCells = 0
  private last: Vector2 | undefined
  private rejection: ZoneStrokeRejection | undefined

  constructor(readonly brush: ZoneBrush, base: SceneryZones) {
    this.base = zoneCellIndex(base)
  }

  add(position: Vector2): ZoneStrokeRejection | undefined {
    if (this.rejection) return this.rejection
    if (this.last?.x === position.x && this.last.y === position.y) return
    const { kind, radius, density, seed } = this.brush
    if (!brushWithinBounds(position, radius) || !isZoneDensity(density) || !isZoneSeed(seed)) {
      this.rejection = 'bounds'
      return this.rejection
    }
    const sweep = zoneSweep(this.last ?? position, position, radius)
    this.last = position
    if (kind === 'erase') this.erase(sweep)
    else if (this.paint(sweep, { kind, density, seed })) return 'capacity'
    return this.rejection
  }

  preview(): ZoneCellWindow | undefined {
    if (this.rejection || (this.painted.empty && this.replaced.size === 0)) return undefined
    return this
  }

  *inBounds(bounds: ZoneWorldBounds): Iterable<ZoneCell> {
    for (const cell of this.base.inBounds(bounds)) {
      if (!this.replaced.has(cell)) yield cell
    }
    yield* this.painted.inBounds(bounds)
  }

  materialize(): SceneryZones | undefined {
    if (!this.preview()) return undefined
    // The index and its rows share the same cell objects. A single identity
    // check avoids allocating coordinate and bucket strings across the layer.
    const cells = this.base.cells.filter(cell => !this.replaced.has(cell))
    if (this.painted.empty) return cells
    for (const cell of this.painted.all()) cells.push(cell)
    return cells.sort(compareZoneCells)
  }

  private erase(sweep: Sweep): void {
    for (const cell of this.coveredBaseCells(sweep)) this.replaced.add(cell)
  }

  private paint(sweep: Sweep, style: ZoneStyle): boolean {
    const [first, last] = sweptRows(sweep)
    for (let y = first; y <= last; y += 1) {
      if (this.paintRow(sweep, y, style)) continue
      this.repaintExisting(sweep, style)
      return true
    }
    return false
  }

  private paintRow(sweep: Sweep, y: number, style: ZoneStyle): boolean {
    const [first, last] = sweptColumns(sweep, y)
    for (let x = first; x <= last; x += 1) {
      if (!coversCell(sweep, x, y)) continue
      if (!this.setCell(x, y, style)) return false
    }
    return true
  }

  private repaintExisting(sweep: Sweep, style: ZoneStyle): void {
    for (const cell of this.coveredBaseCells(sweep)) this.setCell(cell.x, cell.y, style)
  }

  private *coveredBaseCells(sweep: Sweep): Iterable<ZoneCell> {
    const [first, last] = sweptRows(sweep)
    for (const cell of this.base.inRows(first, last, row => sweptColumns(sweep, row))) {
      if (coversCell(sweep, cell.x, cell.y)) yield cell
    }
  }

  private setCell(x: number, y: number, style: ZoneStyle): boolean {
    const key = zoneCellKey(x, y)
    const cell = this.painted.get(key, x, y) ?? this.base.cellAt(key)
    if (cell && sameZoneStyle(cell, style)) return true
    if (cell) this.replaced.add(cell)
    else {
      if (this.base.cells.length + this.newCells >= MAX_ZONE_CELLS) return false
      this.newCells += 1
    }
    this.painted.set(key, { x, y, ...style })
    return true
  }
}
