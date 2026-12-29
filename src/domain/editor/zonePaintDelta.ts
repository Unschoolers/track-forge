import { ZONE_CELL_SIZE, zoneCellKey, type ZoneCell } from '@/domain/track/sceneryZones'
import type { ZoneWorldBounds } from '@/domain/track/zoneCellIndex'

const CELLS_PER_BUCKET = 16

interface PaintBucket {
  readonly x: number
  readonly y: number
  readonly cells: Map<string, ZoneCell>
}

function bucketCoordinate(cellCoordinate: number): number {
  return Math.floor(cellCoordinate / CELLS_PER_BUCKET)
}

/** Incrementally bucket only painted cells for camera-local previews. */
export class ZonePaintDelta {
  private readonly buckets = new Map<string, PaintBucket>()

  get empty(): boolean { return this.buckets.size === 0 }

  get(key: string, x: number, y: number): ZoneCell | undefined {
    return this.buckets.get(zoneCellKey(bucketCoordinate(x), bucketCoordinate(y)))?.cells.get(key)
  }

  set(key: string, cell: ZoneCell): void {
    const x = bucketCoordinate(cell.x)
    const y = bucketCoordinate(cell.y)
    const bucketKey = zoneCellKey(x, y)
    const bucket = this.buckets.get(bucketKey)
    if (bucket) bucket.cells.set(key, cell)
    else this.buckets.set(bucketKey, { x, y, cells: new Map([[key, cell]]) })
  }

  *all(): Iterable<ZoneCell> {
    for (const { cells } of this.buckets.values()) yield* cells.values()
  }

  *inBounds(bounds: ZoneWorldBounds): Iterable<ZoneCell> {
    const left = Math.floor(bounds.left / ZONE_CELL_SIZE)
    const top = Math.floor(bounds.top / ZONE_CELL_SIZE)
    const right = Math.floor(bounds.right / ZONE_CELL_SIZE)
    const bottom = Math.floor(bounds.bottom / ZONE_CELL_SIZE)
    for (const bucket of this.bucketsIn({ left: bucketCoordinate(left), top: bucketCoordinate(top),
      right: bucketCoordinate(right), bottom: bucketCoordinate(bottom) })) {
      for (const cell of bucket.cells.values()) {
        if (cell.x >= left && cell.x <= right && cell.y >= top && cell.y <= bottom) yield cell
      }
    }
  }

  private *bucketsIn(bounds: ZoneWorldBounds): Iterable<PaintBucket> {
    const { left, top, right, bottom } = bounds
    const area = (right - left + 1) * (bottom - top + 1)
    if (area > this.buckets.size) {
      for (const bucket of this.buckets.values()) {
        if (bucket.x >= left && bucket.x <= right && bucket.y >= top && bucket.y <= bottom) yield bucket
      }
      return
    }
    for (let y = top; y <= bottom; y += 1) {
      for (let x = left; x <= right; x += 1) {
        const bucket = this.buckets.get(zoneCellKey(x, y))
        if (bucket) yield bucket
      }
    }
  }
}
