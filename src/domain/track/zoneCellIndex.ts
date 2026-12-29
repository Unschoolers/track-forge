import {
  compareZoneCells, MAX_ZONE_CELLS, type SceneryZones, ZONE_CELL_SIZE, zoneCellKey, type ZoneCell, type ZoneKind,
} from './sceneryZones'

const HALF = 0.5

export interface ZoneWorldBounds {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

export interface ZoneCellWindow {
  inBounds(bounds: ZoneWorldBounds): Iterable<ZoneCell>
}

type Columns = readonly [minX: number, maxX: number]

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

/** A saved layer shares one immutable index across rendering and brush strokes. */
export class ZoneCellIndex implements ZoneCellWindow {
  readonly cells: readonly ZoneCell[]
  private readonly rows: CellRow[] = []
  private readonly cellsByKey = new Map<string, ZoneCell>()

  constructor(zones: SceneryZones) {
    this.cells = zones.slice(0, MAX_ZONE_CELLS).sort(compareZoneCells)
    for (const cell of this.cells) {
      const row = this.rows.at(-1)
      if (row?.y === cell.y) row.cells.push(cell)
      else this.rows.push({ y: cell.y, cells: [cell] })
      this.cellsByKey.set(zoneCellKey(cell.x, cell.y), cell)
    }
  }

  cellAt(key: string): ZoneCell | undefined {
    return this.cellsByKey.get(key)
  }

  kindAt(x: number, y: number): ZoneKind | undefined {
    return this.cellAt(zoneCellKey(x, y))?.kind
  }

  inBounds({ left, top, right, bottom }: ZoneWorldBounds): Iterable<ZoneCell> {
    const columns: Columns = [Math.floor(left / ZONE_CELL_SIZE), Math.floor(right / ZONE_CELL_SIZE)]
    return this.inRows(Math.floor(top / ZONE_CELL_SIZE), Math.floor(bottom / ZONE_CELL_SIZE), () => columns)
  }

  *inRows(minY: number, maxY: number, columnsAt: (y: number) => Columns): Iterable<ZoneCell> {
    for (let index = lowerBound(this.rows, minY, rowPosition); index < this.rows.length; index++) {
      const row = this.rows[index]
      if (!row || row.y > maxY) break
      yield* this.cellsInRow(row, columnsAt(row.y))
    }
  }

  private *cellsInRow({ cells }: CellRow, [minX, maxX]: Columns): Iterable<ZoneCell> {
    for (let index = lowerBound(cells, minX, columnPosition); index < cells.length; index++) {
      const cell = cells[index]
      if (!cell || cell.x > maxX) break
      yield cell
    }
  }
}

// Undo retains old layer arrays. Only an active placement or stroke needs to retain its full index.
const indices = new WeakMap<SceneryZones, WeakRef<ZoneCellIndex>>()

export function zoneCellIndex(zones: SceneryZones): ZoneCellIndex {
  const cached = indices.get(zones)?.deref()
  if (cached) return cached
  const index = new ZoneCellIndex(zones)
  indices.set(zones, new WeakRef(index))
  return index
}
