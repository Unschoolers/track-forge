import { expect, it } from 'vitest'
import { MAX_PAINT_CHUNKS, PAINT_GRID, PAINT_TILE_SIZE } from '@/domain/track/texturePaint'
import { GROUND_TILE_SIZE } from '@/presentation/environments/groundTexture'
import { textureChunkCacheKey } from '@/presentation/environments/texturePaintMasks'
import { paintTileResolution } from '@/presentation/environments/texturePaint'
import { paintAtlasPlan } from '@/phaser/rendering/paintedGroundAtlas'

it('aligns paint with world tiles, avoids Phaser REPEAT and bounds raw GPU payload', () => {
  expect(PAINT_TILE_SIZE).toBe(GROUND_TILE_SIZE)
  expect(PAINT_TILE_SIZE % PAINT_GRID).toBe(0)
  for (let count = 1; count <= MAX_PAINT_CHUNKS; count++) {
    const size = paintTileResolution(count)
    expect(size & (size - 1)).not.toBe(0)
    expect(count * size ** 2 * 4).toBeLessThanOrEqual(48 * 1024 ** 2)
    expect(count * paintTileResolution(count, true) ** 2 * 4).toBeLessThanOrEqual(16 * 1024 ** 2)
    const plan = paintAtlasPlan(count, true)
    expect(plan.bytes).toBeLessThanOrEqual(48 * 1024 ** 2)
    expect(plan.pages.every(page => page.width <= 2048 && page.height <= 2048)).toBe(true)
    expect(plan.resolution).toBeGreaterThan(GROUND_TILE_SIZE)
    expect(paintAtlasPlan(count, false).bytes).toBeLessThanOrEqual(24 * 1024 ** 2)
  }
  expect(paintAtlasPlan(21, true).resolution).toBeGreaterThanOrEqual(680)
  expect(paintTileResolution(21)).toBeGreaterThanOrEqual(510)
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
