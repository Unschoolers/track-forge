import { MAX_PAINT_CHUNKS, MAX_PAINT_TILE_INDEX, PAINT_SAMPLES, type TextureChunk, type TexturePaint } from './texturePaint'

// A is empty. Each material has 15 coverage levels and no other zero-coverage encoding.
const invalidSample = /[^A-PR-Za-fh-v]/

function isTileIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && Math.abs(value) <= MAX_PAINT_TILE_INDEX
}

function readChunk(value: unknown): TextureChunk | undefined {
  if (!value || typeof value !== 'object' || !('x' in value) || !('y' in value) || !('data' in value)) return
  const { x, y, data } = value
  if (!isTileIndex(x) || !isTileIndex(y) || typeof data !== 'string' || data.length !== PAINT_SAMPLES) return
  if (invalidSample.test(data) || !/[^A]/.test(data)) return
  return { x, y, data }
}

/** Keep usable cosmetic chunks without invalidating the playable course. */
export function decodeTexturePaint(value: unknown): TexturePaint | undefined {
  if (!Array.isArray(value) || value.length > MAX_PAINT_CHUNKS) return
  const paint: TextureChunk[] = []
  const tiles = new Set<string>()
  for (const entry of value) {
    const chunk = readChunk(entry)
    if (!chunk) continue
    const tile = `${chunk.x}:${chunk.y}`
    if (tiles.has(tile)) continue
    tiles.add(tile)
    paint.push(chunk)
  }
  return paint.length ? paint : undefined
}
