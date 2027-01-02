import { clamp } from '@/domain/geometry/math'
import type { CarId } from '@/domain/carId'
import { PAINT_COLUMNS, PAINT_ROWS, PaintGrid } from '@/domain/party/paint'
import { LivePaintSurface, type PaintCoverage } from './livePaintSurface'

export interface LiveBrush {
  readonly tool: 'brush' | 'fill' | 'camo' | 'erase'
  readonly color: string
  readonly secondary: string
  /** Diameter as a fraction of the car's length. */
  readonly size: number
}

interface Stroke {
  x: number
  y: number
  radius: number
  slot: number
  before: string | undefined
}

const HISTORY_LIMIT = 16
const HALF = .5
const MIN_RADIUS = 1 / PAINT_COLUMNS
const HEX = /^#[a-f0-9]{6}$/i
const CAMO = { x: .42, y: .58, shear: .19, detail: .8, width: 64, height: 32 }

function camouflage(grid: PaintGrid, secondary: number) {
  for (let i = 0; i < grid.cells.length; i++) {
    const x = i % PAINT_COLUMNS * CAMO.width / PAINT_COLUMNS
    const y = Math.floor(i / PAINT_COLUMNS) * CAMO.height / PAINT_ROWS
    const wave = Math.sin(x * CAMO.x + y * CAMO.shear) + Math.cos(y * CAMO.y - x * CAMO.shear)
    if (wave + HALF * Math.sin((x + y) * CAMO.detail) > 0) grid.cells[i] = secondary
  }
}

function unit(value: number) { return clamp(value, 0, 1) }

/** Project onto the entire pointer segment so fast swipes never skip cells. */
function drawStroke(cells: Uint8Array, stroke: Stroke, x: number, y: number, aspect: number) {
  const dx = x - stroke.x
  const dy = (y - stroke.y) * aspect
  const lengthSquared = dx * dx + dy * dy
  const radiusSquared = stroke.radius * stroke.radius
  for (let i = 0; i < cells.length; i++) {
    const u = (i % PAINT_COLUMNS + HALF) / PAINT_COLUMNS - stroke.x
    const v = ((Math.floor(i / PAINT_COLUMNS) + HALF) / PAINT_ROWS - stroke.y) * aspect
    const t = lengthSquared ? unit((u * dx + v * dy) / lengthSquared) : 0
    const a = u - t * dx, b = v - t * dy
    if (a * a + b * b <= radiusSquared) cells[i] = stroke.slot
  }
  stroke.x = x
  stroke.y = y
}

/** Per-slot temporary artwork. No connection to equipped cosmetics or Garage writes. */
export class LivePaint {
  private readonly grid = new PaintGrid()
  private readonly surface: LivePaintSurface
  private readonly history: string[] = []
  private stroke: Stroke | undefined

  constructor(car: CarId, coverage: PaintCoverage = 'body-mask') {
    this.surface = new LivePaintSurface(car, coverage)
  }

  get canvas(): HTMLCanvasElement { return this.surface.canvas }
  contains(x: number, y: number) { return this.surface.contains(x, y) }
  get canUndo(): boolean { return this.history.length > 0 }

  begin(brush: LiveBrush, x: number, y: number): boolean {
    this.end()
    if (!HEX.test(brush.color) || !HEX.test(brush.secondary) || !Number.isFinite(brush.size)) return false
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false
    const before = this.encode()
    if (brush.tool === 'fill' || brush.tool === 'camo') {
      this.grid.palette.fill(0)
      this.grid.cells.fill(0)
      this.grid.cells.fill(this.grid.color(brush.color))
      if (brush.tool === 'camo') camouflage(this.grid, this.grid.color(brush.secondary))
      if (!this.surface.update(this.grid)) return false
      this.remember(before)
      return true
    }
    const slot = brush.tool === 'erase' ? 0 : this.grid.color(brush.color)
    const radius = Math.max(MIN_RADIUS, unit(brush.size) * HALF)
    this.stroke = { slot, radius, x: unit(x), y: unit(y), before }
    return this.move(x, y)
  }

  move(x: number, y: number): boolean {
    const stroke = this.stroke
    if (!stroke || !Number.isFinite(x) || !Number.isFinite(y)) return false
    drawStroke(this.grid.cells, stroke, unit(x), unit(y), this.canvas.height / this.canvas.width)
    if (!this.surface.update(this.grid)) return false
    if (stroke.before) this.remember(stroke.before)
    stroke.before = undefined
    return true
  }

  end(): void { this.stroke = undefined }

  private remember(before: string): void {
    this.history.push(before)
    if (this.history.length > HISTORY_LIMIT) this.history.shift()
  }

  undo() {
    this.end()
    const before = this.history.pop()
    return before !== undefined && this.restore(before)
  }

  encode() { return this.grid.encode() }

  apply(data: string) {
    if (!this.grid.apply(data)) return false
    this.end()
    this.history.length = 0
    return this.surface.update(this.grid)
  }

  private restore(data: string) {
    return this.grid.apply(data) && this.surface.update(this.grid)
  }
}
