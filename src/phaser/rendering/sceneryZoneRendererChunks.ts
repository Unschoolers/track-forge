import { drawBlockGround } from '@/presentation/environments/blockGround'
import { zoneCellKey } from '@/domain/track/sceneryZones'
import type { WorldBounds } from '@/presentation/environments/groundTexture'
import { createArtCanvas } from '@/presentation/environments/meadowBitmapArt'
import type { ZoneItem } from '@/presentation/environments/zonePlacement'
import { createZoneStamp, ZONE_STAMP_SCALE, zoneSpriteRotation } from '@/presentation/environments/zoneStamps'

import { ZONE_CHUNK_SIZE as CHUNK_SIZE, zoneStampBounds } from '@/presentation/environments/zoneViewBounds'
const RGBA_BYTES = 4
const CHUNK_TEXTURE_BUDGET = 23_068_672 // 22 MiB
const CHUNK_PIXELS_PER_UNIT = {
  double: 2, supersampled: 1.5, native: 1, half: .5, quarter: .25, eighth: .125,
  sixteenth: .0625, thirtySecond: .03125,
}
const RESOLUTION_DIVISORS = Object.values(CHUNK_PIXELS_PER_UNIT).map(density => 1 / density)
export const ZONE_CHUNK_GUTTER = 1
const GUTTER_SIDES = 2
const RADIUS_RATIO = 0.5

interface MutableBounds {
  left: number
  top: number
  right: number
  bottom: number
}

export interface ZoneChunk {
  readonly bounds: MutableBounds
  readonly items: ZoneItem[]
}

function addStampToChunk(chunks: Map<string, ZoneChunk>, x: number, y: number, bounds: WorldBounds, item: ZoneItem): void {
  const key = zoneCellKey(x, y)
  const left = Math.max(x * CHUNK_SIZE, Math.floor(bounds.left))
  const top = Math.max(y * CHUNK_SIZE, Math.floor(bounds.top))
  const right = Math.min((x + 1) * CHUNK_SIZE, Math.ceil(bounds.right))
  const bottom = Math.min((y + 1) * CHUNK_SIZE, Math.ceil(bounds.bottom))
  const chunk = chunks.get(key)
  if (!chunk) {
    chunks.set(key, { bounds: { left, top, right, bottom }, items: [item] })
    return
  }
  chunk.bounds.left = Math.min(chunk.bounds.left, left)
  chunk.bounds.top = Math.min(chunk.bounds.top, top)
  chunk.bounds.right = Math.max(chunk.bounds.right, right)
  chunk.bounds.bottom = Math.max(chunk.bounds.bottom, bottom)
  chunk.items.push(item)
}

export function planZoneChunks(items: readonly ZoneItem[], window?: WorldBounds): ReadonlyMap<string, ZoneChunk> {
  const chunks = new Map<string, ZoneChunk>()
  for (const item of items) {
    const bounds = zoneStampBounds(item)
    const firstX = Math.floor(Math.max(bounds.left, window?.left ?? -Infinity) / CHUNK_SIZE)
    const firstY = Math.floor(Math.max(bounds.top, window?.top ?? -Infinity) / CHUNK_SIZE)
    const endX = Math.ceil(Math.min(bounds.right, window?.right ?? Infinity) / CHUNK_SIZE)
    const endY = Math.ceil(Math.min(bounds.bottom, window?.bottom ?? Infinity) / CHUNK_SIZE)
    for (let y = firstY; y < endY; y += 1) {
      for (let x = firstX; x < endX; x += 1) addStampToChunk(chunks, x, y, bounds, item)
    }
  }
  return chunks
}

export function zoneChunkTextureBounds(bounds: WorldBounds, divisor: number): WorldBounds {
  return {
    left: Math.floor(bounds.left / divisor) * divisor, top: Math.floor(bounds.top / divisor) * divisor,
    right: Math.ceil(bounds.right / divisor) * divisor, bottom: Math.ceil(bounds.bottom / divisor) * divisor,
  }
}

export function chooseZoneChunkDivisor(chunks: ReadonlyMap<string, ZoneChunk>): number {
  for (const divisor of RESOLUTION_DIVISORS) {
    let pixels = 0
    for (const chunk of chunks.values()) {
      const bounds = zoneChunkTextureBounds(chunk.bounds, divisor)
      pixels += zoneChunkPixels(bounds.right - bounds.left, divisor) * zoneChunkPixels(bounds.bottom - bounds.top, divisor)
    }
    if (pixels * RGBA_BYTES <= CHUNK_TEXTURE_BUDGET) return divisor
  }
  throw new Error('Scenery zone artwork exceeds its texture budget')
}

function zoneChunkPixels(worldSize: number, divisor: number): number {
  return Math.round(worldSize / divisor) + GUTTER_SIDES * ZONE_CHUNK_GUTTER
}

function drawZoneStamp(context: CanvasRenderingContext2D, item: ZoneItem, night: boolean): void {
  const source = createZoneStamp(item, night, 0)
  const size = item.size * ZONE_STAMP_SCALE
  const half = size * RADIUS_RATIO
  const angle = zoneSpriteRotation(item)
  if (angle === 0) {
    context.drawImage(source, item.x - half, item.y - half, size, size)
    return
  }
  context.save()
  context.translate(item.x, item.y)
  context.rotate(angle)
  context.drawImage(source, -half, -half, size, size)
  context.restore()
}

export function bakeZoneChunk(chunk: ZoneChunk, bounds: WorldBounds, divisor: number, night: boolean): HTMLCanvasElement {
  const { canvas, context } = createArtCanvas(zoneChunkPixels(bounds.right - bounds.left, divisor), zoneChunkPixels(bounds.bottom - bounds.top, divisor))
  const scale = 1 / divisor
  context.setTransform(scale, 0, 0, scale, ZONE_CHUNK_GUTTER - bounds.left * scale, ZONE_CHUNK_GUTTER - bounds.top * scale)
  for (const item of chunk.items) drawBlockGround(context, item, night)
  for (const item of chunk.items) drawZoneStamp(context, item, night)
  return canvas
}
