import { expect, it } from 'vitest'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { LEGACY_ZONE_CELLS, MAX_ZONE_CELLS, type ZoneCell } from '@/domain/track/sceneryZones'
import { MAX_RACE_ZONE_TEXTURES, zoneRaceCoverage } from '@/phaser/rendering/sceneryZoneRaceCoverage'
import {
  CHUNK_TEXTURE_BUDGET, planRaceZoneDivisors, type ZoneChunk, zoneChunkTextureBytes,
} from '@/phaser/rendering/sceneryZoneRendererChunks'

const cell: ZoneCell = { x: 0, y: 0, kind: 'forest', density: 100, seed: 7 }
const terrain = { cellSize: 32, cells: [] }
const road = (y: number) => buildRoadPath([
  { x: -600, y, surface: 'street' },
  { x: 600, y, surface: 'street' },
], terrain, undefined, 'point-to-point')

it('keeps signed chunks near both routes at roadside detail and retains distant off-road art', () => {
  const split = { id: 'alternative', entryIndex: 0, exitIndex: 1, path: road(3072) }
  const zones = Array.from({ length: MAX_ZONE_CELLS }, (_, i) => ({
    ...cell, x: i % 256 - 128, y: Math.floor(i / 256) - 256,
  }))
  const coverage = zoneRaceCoverage({ ...road(-800), splits: [split] }, zones)
  const tile: ZoneChunk = { bounds: { left: 0, top: 0, right: 256, bottom: 256 }, items: [] }
  const chunks = new Map([['-1:-4', tile], ['-1:12', tile], ['-1:17', tile], ['-1:4', tile]])
  const divisors = planRaceZoneDivisors(chunks, coverage)
  expect(coverage.restrictToRoute).toBe(false)
  expect(coverage.placementWindow?.top).toBeLessThan(-800 - 6 * 256)
  expect(coverage.placementWindow?.bottom).toBeGreaterThan(3072 + 6 * 256)
  expect(coverage.placementWindow?.bottom).toBeLessThan(6000)
  expect(divisors.get('-1:-4')).toBe(2)
  expect(divisors.get('-1:12')).toBe(2)
  expect(divisors.get('-1:17')).toBe(8)
  expect(divisors.get('-1:4')).toBe(8)
})

it('limits extreme dispersal to a padded road corridor without affecting normal excursion tiles', () => {
  const zones = Array.from({ length: LEGACY_ZONE_CELLS + 1 }, (_, i) => ({ ...cell, x: i * 16 }))
  const coverage = zoneRaceCoverage(road(0), zones)
  expect(coverage.restrictToRoute).toBe(true)
  expect(coverage.placementWindow?.left).toBeLessThan(-2304)
  expect(coverage.placementWindow?.right).toBeGreaterThan(2304)
  expect(coverage.distanceByTile.get('-1:6')).toBe(6)
  expect(coverage.distanceByTile.has('-1:7')).toBe(false)
  expect(coverage.distanceByTile.has('4096:0')).toBe(false)
})

it.each([false, true])('fits full-size chunks and gutters in budget under heavy roadside and off-road paint, mixed=%s', mixed => {
  const chunks = new Map<string, ZoneChunk>()
  const distanceByTile = new Map<string, number>()
  for (let x = 0; x < MAX_RACE_ZONE_TEXTURES + 500; x += 1) {
    const id = `${x}:0`
    chunks.set(id, { ...(mixed && { layers: 'mixed' }), bounds: { left: x * 256, top: 0, right: (x + 1) * 256, bottom: 256 }, items: [] })
    if (x >= 2000) distanceByTile.set(id, x >= 4000 ? 0 : 5)
  }
  const divisors = planRaceZoneDivisors(chunks, { distanceByTile })
  let bytes = 0
  for (const [id, chunk] of chunks) {
    const divisor = divisors.get(id)
    if (divisor !== undefined) bytes += zoneChunkTextureBytes(chunk, divisor)
  }
  expect(divisors.size).toBe(MAX_RACE_ZONE_TEXTURES)
  expect(divisors.get('8691:0')).toBeGreaterThan(2)
  expect(divisors.get('3999:0')).toBeLessThanOrEqual(16)
  expect(divisors.has('1999:0')).toBe(false)
  expect(bytes).toBeLessThanOrEqual(CHUNK_TEXTURE_BUDGET)
})
