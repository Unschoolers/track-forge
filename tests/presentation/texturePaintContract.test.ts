import { expect, it } from 'vitest'
import { MAX_PAINT_CHUNKS, PAINT_GRID, PAINT_TILE_SIZE } from '@/domain/track/texturePaint'
import { GROUND_TILE_SIZE } from '@/presentation/environments/groundTexture'
import { PAINT_TILE_RESOLUTION, textureChunkCacheKey } from '@/presentation/environments/texturePaint'

it('aligns paint with world tiles, avoids Phaser REPEAT and bounds raw GPU payload', () => {
  expect(PAINT_TILE_SIZE).toBe(GROUND_TILE_SIZE)
  expect(PAINT_TILE_SIZE % PAINT_GRID).toBe(0)
  expect(PAINT_TILE_RESOLUTION & (PAINT_TILE_RESOLUTION - 1)).not.toBe(0)
  expect(MAX_PAINT_CHUNKS * PAINT_TILE_RESOLUTION ** 2 * 4).toBeLessThanOrEqual(16 * 1024 ** 2)
})

it('includes facing corners in cache keys even at negative tile coordinates', () => {
  const data = 'P'.repeat(PAINT_GRID ** 2)
  const center = { x: -1, y: -1, data }
  const corner = { x: 0, y: 0, data }
  const key = textureChunkCacheKey(center, [center, corner])
  expect(textureChunkCacheKey(center, [corner, center])).toBe(key)
  expect(textureChunkCacheKey(center, [center, { ...corner, data: `B${data.slice(1)}` }])).not.toBe(key)
  expect(textureChunkCacheKey(center, [center, { ...corner, data: `${data.slice(1)}B` }])).toBe(key)
})
