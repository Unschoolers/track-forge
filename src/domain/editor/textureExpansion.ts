import type { Vector2 } from '@/domain/model'
import { MAX_PAINT_CHUNKS, MAX_PAINT_TILE_INDEX, PAINT_GRID, PAINT_SAMPLES, PAINT_TILE_SIZE, type TexturePaint } from '@/domain/track/texturePaint'

const SAMPLE_SIZE = PAINT_TILE_SIZE / PAINT_GRID
const HALF_CELL = 0.5
const EMPTY_SAMPLE = 'A'.charCodeAt(0)
const EXPANSION_FACTOR = 2

type ExpansionFailure = 'bounds' | 'capacity'
type TextureExpansionPlan =
  | { readonly ok: true; readonly paint: TexturePaint }
  | { readonly ok: false; readonly reason: ExpansionFailure }

interface ExpandedTextureTile extends Vector2 {
  readonly samples: Uint8Array
}

/** Each source texel covers a 2×2 block after resolving the fractional pivot
 * against the destination texel centers. Empty texels allocate no chunks. */
export function planTextureExpansion(paint: TexturePaint, center: Vector2 | undefined): TextureExpansionPlan {
  if (!center || !paint.length) return { ok: true, paint }
  const offset = {
    x: Math.ceil(-center.x / SAMPLE_SIZE - HALF_CELL),
    y: Math.ceil(-center.y / SAMPLE_SIZE - HALF_CELL),
  }
  if (!Number.isFinite(offset.x) || !Number.isFinite(offset.y)) return { ok: false, reason: 'bounds' }
  const tiles = new Map<string, ExpandedTextureTile>()
  for (const chunk of paint) {
    const origin = {
      x: chunk.x * PAINT_GRID * EXPANSION_FACTOR + offset.x,
      y: chunk.y * PAINT_GRID * EXPANSION_FACTOR + offset.y,
    }
    const reason = expandPaintChunk(chunk.data, origin, tiles)
    if (reason) return { ok: false, reason }
  }
  return {
    ok: true,
    paint: [...tiles.values()].sort((a, b) => a.y - b.y || a.x - b.x)
      .map(({ x, y, samples }) => ({ x, y, data: String.fromCharCode(...samples) })),
  }
}

function expandPaintChunk(data: string, origin: Vector2, tiles: Map<string, ExpandedTextureTile>): ExpansionFailure | undefined {
  for (let index = 0; index < data.length; index += 1) {
    const sample = data.charCodeAt(index)
    if (sample === EMPTY_SAMPLE) continue
    const x = origin.x + (index % PAINT_GRID) * EXPANSION_FACTOR
    const y = origin.y + Math.floor(index / PAINT_GRID) * EXPANSION_FACTOR
    const reason = writeSample(tiles, x, y, sample) ?? writeSample(tiles, x + 1, y, sample) ??
      writeSample(tiles, x, y + 1, sample) ?? writeSample(tiles, x + 1, y + 1, sample)
    if (reason) return reason
  }
}

function writeSample(tiles: Map<string, ExpandedTextureTile>, column: number, row: number, sample: number): ExpansionFailure | undefined {
  const x = Math.floor(column / PAINT_GRID)
  const y = Math.floor(row / PAINT_GRID)
  if (Math.abs(x) > MAX_PAINT_TILE_INDEX || Math.abs(y) > MAX_PAINT_TILE_INDEX) return 'bounds'
  const key = `${x}:${y}`
  let tile = tiles.get(key)
  if (!tile) {
    if (tiles.size >= MAX_PAINT_CHUNKS) return 'capacity'
    tile = { x, y, samples: new Uint8Array(PAINT_SAMPLES).fill(EMPTY_SAMPLE) }
    tiles.set(key, tile)
  }
  const localX = column - x * PAINT_GRID
  const localY = row - y * PAINT_GRID
  tile.samples[localY * PAINT_GRID + localX] = sample
}
