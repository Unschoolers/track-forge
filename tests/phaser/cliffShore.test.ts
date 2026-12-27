import { describe, expect, it } from 'vitest'
import { WORLD_ELEVATION } from '@/domain/config'
import type { TerrainCell } from '@/domain/model'
import { compileTerrainSurface } from '@/domain/terrain/terrainSurface'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { cliffShoreSegments } from '@/presentation/environments/cliffShore'
import { GROUND_TILE_SIZE } from '@/presentation/environments/groundTexture'
import { indexBitmapItems, terrainBitmapIndex } from '@/presentation/environments/meadowBitmapTiles'
import { ridgeRun } from '../fixtures/ridgeRun'

const cell = WORLD_ELEVATION.cellSize

function surface(cells: readonly TerrainCell[]) {
  return compileTerrainSurface({ cellSize: cell, cells }, [])
}

function strip(kind: TerrainCell['kind'], row: number, firstColumn: number, lastColumn: number): TerrainCell[] {
  return Array.from({ length: lastColumn - firstColumn + 1 }, (_, index) => ({ column: firstColumn + index, row, kind }))
}

describe('cliff shoreline overlay', () => {
  it('matches only the shared part of long straight edges across a tile seam', () => {
    const segments = cliffShoreSegments(surface([
      ...strip('hill', 0, -12, 16),
      ...strip('water', -1, -4, 10),
    ]))
    const ranges = segments.map(({ start, end }) => {
      expect(start.y).toBe(0)
      expect(end.y).toBe(0)
      return { left: Math.min(start.x, end.x), right: Math.max(start.x, end.x) }
    }).sort((a, b) => a.left - b.left)

    expect(ranges[0]?.left).toBe(-4 * cell)
    expect(ranges.at(-1)?.right).toBe(11 * cell)
    let previousEnd = -4 * cell
    for (const { left, right } of ranges) {
      expect(left).toBeCloseTo(previousEnd)
      expect(right - left).toBeGreaterThan(0)
      expect(right - left).toBeLessThanOrEqual(GROUND_TILE_SIZE)
      previousEnd = right
    }

    const index = indexBitmapItems(segments, segment => [segment.start, segment.end], 2)
    const crossesSeam = ({ start, end }: (typeof segments)[number]) =>
      Math.min(start.x, end.x) <= GROUND_TILE_SIZE && Math.max(start.x, end.x) >= GROUND_TILE_SIZE
    const seam = index.get('0:0')?.filter(crossesSeam)
    expect(seam?.length).toBeGreaterThan(0)
    expect(index.get('1:0')?.filter(crossesSeam)).toEqual(seam)
  })

  it('ignores a hill and water that meet only at a corner', () => {
    expect(cliffShoreSegments(surface([
      { kind: 'hill', column: 0, row: 0 },
      { kind: 'water', column: 1, row: -1 },
    ]))).toEqual([])
  })

  it.each(['water', 'hill'] as const)('does not draw a cliff where %s borders bare ground', kind => {
    expect(cliffShoreSegments(surface(strip(kind, -2, -4, 6)))).toEqual([])
  })

  it('bakes the same joins once in races and in the split editor hill layer', () => {
    const geometry = buildTrackGeometry(ridgeRun())
    const joins = (part: 'all' | 'hill' | 'water') =>
      Object.fromEntries([...terrainBitmapIndex(geometry, part === 'all', part)]
        .map(([key, items]) => [key, items.filter(item => item.kind === 'cliff-shore')] as const)
        .filter(([, items]) => items.length > 0))
    const combined = joins('all')
    expect(Object.keys(combined).length).toBeGreaterThan(0)
    expect(joins('hill')).toEqual(combined)
    expect(joins('water')).toEqual({})
  })

  it('softens a Ridge Run stair corner while its water hazard stays on the original edge', () => {
    const { terrainSurface } = buildTrackGeometry(ridgeRun()).path
    const corner = { x: 12 * cell, y: -6 * cell }
    const segments = cliffShoreSegments(terrainSurface)
    const softened = segments.some(({ start, end }) => {
      const east = (start.x + end.x) / 2 - corner.x
      const north = corner.y - (start.y + end.y) / 2
      return east > 1 && east < cell / 2 && north > 1 && north < cell / 2 &&
        start.x !== end.x && start.y !== end.y
    })
    expect(softened).toBe(true)
    expect(segments.flatMap(({ start, end }) => [start, end])).not.toContainEqual(corner)

    const probes = [[1, -1], [-1, -1], [-1, 1], [1, 1]] as const
    expect(probes.map(([dx, dy]) => terrainSurface.materialAt({ x: corner.x + dx, y: corner.y + dy })))
      .toEqual(['water', 'grass', 'grass', 'grass'])
  })
})
