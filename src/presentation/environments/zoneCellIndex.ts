import {
  compareZoneCells, MAX_ZONE_CELLS, type SceneryZones, ZONE_CELL_SIZE, zoneCellKey, type ZoneCell, type ZoneKind,
} from '@/domain/track/sceneryZones'
import type { WorldBounds } from './groundTexture'

const HALF = 0.5

interface CellRow {
  readonly y: number
  readonly cells: ZoneCell[]
}

function lowerBound<T>(values: readonly T[], coordinate: number, position: (value: T) => number): number {
  let low = 0
  let high = values.length
  while (low < high) {
    const middle = Math.floor((low + high) * HALF)
    const value = values[middle]
    if (value !== undefined && position(value) < coordinate) low = middle + 1
    else high = middle
  }
  return low
}

const rowPosition = (row: CellRow) => row.y
const columnPosition = (cell: ZoneCell) => cell.x

/** Ordered sparse rows also make fit-to-track work independent of empty world area. */
export class ZoneCellIndex {
  readonly cells: readonly ZoneCell[]
  private readonly rows: CellRow[] = []
  private readonly kinds = new Map<string, ZoneKind>()

  constructor(zones: SceneryZones) {
    this.cells = zones.slice(0, MAX_ZONE_CELLS).sort(compareZoneCells)
    for (const cell of this.cells) {
      const row = this.rows.at(-1)
      if (row?.y === cell.y) row.cells.push(cell)
      else this.rows.push({ y: cell.y, cells: [cell] })
      this.kinds.set(zoneCellKey(cell.x, cell.y), cell.kind)
    }
  }

  kindAt(x: number, y: number): ZoneKind | undefined {
    return this.kinds.get(zoneCellKey(x, y))
  }

  *inBounds({ left, top, right, bottom }: WorldBounds): Iterable<ZoneCell> {
    const minX = Math.floor(left / ZONE_CELL_SIZE)
    const maxX = Math.floor(right / ZONE_CELL_SIZE)
    const minY = Math.floor(top / ZONE_CELL_SIZE)
    const maxY = Math.floor(bottom / ZONE_CELL_SIZE)
    for (let index = lowerBound(this.rows, minY, rowPosition); index < this.rows.length; index++) {
      const row = this.rows[index]
      if (!row || row.y > maxY) break
      yield* this.cellsInRow(row, minX, maxX)
    }
  }

  private *cellsInRow({ cells }: CellRow, minX: number, maxX: number): Iterable<ZoneCell> {
    for (let index = lowerBound(cells, minX, columnPosition); index < cells.length; index++) {
      const cell = cells[index]
      if (!cell || cell.x > maxX) break
      yield cell
    }
  }
}

const indices = new WeakMap<SceneryZones, ZoneCellIndex>()

export function zoneCellIndex(zones: SceneryZones): ZoneCellIndex {
  const cached = indices.get(zones)
  if (cached) return cached
  const index = new ZoneCellIndex(zones)
  indices.set(zones, index)
  return index
}
