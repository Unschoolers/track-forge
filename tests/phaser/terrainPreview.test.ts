import { describe, expect, it, vi } from 'vitest'
import { TERRAIN_LIMITS } from '@/domain/config'
import { terrainPreviewBucketKey, type TerrainImpactPreview, type TerrainCellPreview } from '@/phaser/input/editorInput'
import {
  buildTerrainPreviewRegions,
  buildTerrainPreviewRoadSegments,
  terrainPreviewSegmentIntersectsBounds,
  TERRAIN_PREVIEW_LIMITS,
} from '@/phaser/rendering/terrainPreview'
import { normalizeTerrain, planTerrainPaint, type TerrainCellCoordinate } from '@/domain/terrain/terrainField'
import type { TerrainCell } from '@/domain/model'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { renderTerrainImpactPreview } from '@/phaser/rendering/terrainRenderer'
import { renderTerrainPreview } from '@/phaser/rendering/terrainRenderer'

function preview(
  cells: TerrainCellPreview['cells'],
  dirtyCells: TerrainCellPreview['dirtyCells'] = cells,
): TerrainImpactPreview {
  const terrain = normalizeTerrain({
    cells: cells.map((cell) => ({ ...cell, kind: 'hill' })),
  })
  return impactPreview(terrain, cells, dirtyCells, 'hill')
}

function impactPreview(
  baseTerrain: TerrainImpactPreview['baseTerrain'],
  cells: readonly TerrainCellCoordinate[],
  dirtyCells: readonly TerrainCellCoordinate[],
  kind: TerrainCellPreview['kind'],
): TerrainImpactPreview {
  const baseCellsByBucket = new Map<string, TerrainCell[]>()
  for (const cell of baseTerrain.cells) {
    const key = terrainPreviewBucketKey(cell.column, cell.row)
    const bucket = baseCellsByBucket.get(key) ?? []
    bucket.push(cell)
    baseCellsByBucket.set(key, bucket)
  }
  const changedCellsByBucket = new Map<string, TerrainCellCoordinate[]>()
  for (const cell of cells) {
    const key = terrainPreviewBucketKey(cell.column, cell.row)
    const bucket = [...(changedCellsByBucket.get(key) ?? [])]
    bucket.push(cell)
    changedCellsByBucket.set(key, bucket)
  }
  return {
    revision: 1,
    position: { x: 16, y: 16 },
    radius: 48,
    kind,
    cells,
    dirtyCells,
    baseTerrain,
    baseCellsByBucket,
    changedCellsByBucket,
  }
}

describe('terrain editor impact preview', () => {
  it('applies sparse disjoint water and level-two edits exactly within each padded region', () => {
    const baseTerrain = normalizeTerrain({
      cells: [
        { column: -20, row: 0, kind: 'water' },
        { column: 30, row: 0, kind: 'hill' },
        { column: 31, row: 0, kind: 'water' },
      ],
    })
    const changed = [{ column: -20, row: 0 }, { column: 30, row: 0 }, { column: 31, row: 0 }]
    for (const kind of ['water', 'hill2', 'ground'] as const) {
      const sparse = impactPreview(baseTerrain, changed, changed, kind)
      const plan = planTerrainPaint(baseTerrain, changed, kind)
      if (!plan.ok) throw new Error(`Expected ${kind} edits to fit`)
      const expected = plan.terrain
      const regions = buildTerrainPreviewRegions(sparse)
      expect(regions).toHaveLength(2)
      for (const region of regions) {
        expect(region.terrain.cells).toEqual(
          expected.cells.filter((cell) =>
            cell.column >= region.terrainBounds.minimumColumn &&
            cell.column <= region.terrainBounds.maximumColumn &&
            cell.row >= region.terrainBounds.minimumRow &&
            cell.row <= region.terrainBounds.maximumRow,
          ),
        )
      }
      expect(buildTerrainPreviewRegions(preview(expected.cells, changed)).map(({ bounds }) => bounds)).toEqual(
        regions.map(({ bounds }) => bounds),
      )
    }
  })

  it('preserves height, contour and road-grade output around disjoint shared-surface windows', () => {
    const service = new TrackGeometryService()
    const baseTerrain = normalizeTerrain({ cells: [] })
    const changed = [{ column: -24, row: 0 }, { column: 28, row: 0 }]
    const sparse = impactPreview(baseTerrain, changed, changed, 'hill2')
    const regions = buildTerrainPreviewRegions(sparse)
    expect(regions).toHaveLength(2)
    const cells = new Map<string, (typeof regions)[number]['terrain']['cells'][number]>()
    for (const region of regions) {
      for (const cell of region.terrain.cells) cells.set(`${cell.column}:${cell.row}`, cell)
    }
    const points = [
      { x: -1800, y: 16, surface: 'street' as const },
      { x: 1800, y: 16, surface: 'street' as const },
    ]
    const shared = service.get({ points, terrain: { cellSize: 32, cells: [...cells.values()] } }).path
    const plan = planTerrainPaint(baseTerrain, changed, 'hill2')
    if (!plan.ok) throw new Error('Expected sparse hills to fit')
    const exact = service.get({ points, terrain: plan.terrain }).path
    const committed = service.get({ points, terrain: baseTerrain }).path
    for (const region of regions) {
      const samples = [
        { x: region.bounds.left + 16, y: region.bounds.top + 16 },
        { x: region.bounds.right - 16, y: region.bounds.bottom - 16 },
      ]
      for (const position of samples) {
        expect(shared.terrainSurface.heightSampleAt(position)).toEqual(exact.terrainSurface.heightSampleAt(position))
      }
      const contourEdges = (surface: typeof shared.terrainSurface) => surface.contours.flatMap((contour) =>
        contour.points.flatMap((start, index) => {
          const end = contour.points[(index + 1) % contour.points.length]
          if (!end || !terrainPreviewSegmentIntersectsBounds(start, end, region.bounds)) return []
          return [`${contour.kind}:${start.x},${start.y}:${end.x},${end.y}`]
        }),
      )
      expect(contourEdges(shared.terrainSurface)).toEqual(contourEdges(exact.terrainSurface))
      expect(buildTerrainPreviewRoadSegments(committed, shared, region.bounds)).toEqual(
        buildTerrainPreviewRoadSegments(committed, exact, region.bounds),
      )
    }
  })

  it('keeps level-two cells in the bounded impact region and previews them as terrain', () => {
    const terrain = normalizeTerrain({
      cells: Array.from({ length: 16 }, (_, index) => ({
        column: index % 4,
        row: Math.floor(index / 4),
        kind: 'hill',
        level: 2,
      })),
    })
    const candidate = impactPreview(terrain, [{ column: 1, row: 1 }], [{ column: 1, row: 1 }], 'hill2')
    const region = buildTerrainPreviewRegions(candidate)[0]
    if (!region) throw new Error('Expected a level-two preview region')
    expect(region.terrain.cells).toContainEqual({ column: 1, row: 1, kind: 'hill', level: 2 })

    const graphics = {
      fillStyle: vi.fn(), fillRect: vi.fn(), lineStyle: vi.fn(),
      strokeCircle: vi.fn(), fillCircle: vi.fn(),
    }
    renderTerrainPreview(graphics as never, candidate, false, {
      hillPlateau: 0x123456,
    } as never)
    expect(graphics.fillStyle).toHaveBeenNthCalledWith(1, 0x123456, 0.2)
    expect(graphics.fillRect).toHaveBeenCalled()
  })

  it('bounds candidate compilation to a fixed number of padded spatial chunks', () => {
    const cells = Array.from({ length: TERRAIN_LIMITS.maximumCells }, (_, index) => ({
      column: (index % 200) * 2,
      row: Math.floor(index / 200) * 2,
    }))
    const dirtyCells = cells.filter((_, index) => index % 97 === 0)

    const regions = buildTerrainPreviewRegions(preview(cells, dirtyCells))

    expect(regions.length).toBeGreaterThan(0)
    expect(regions).toHaveLength(TERRAIN_PREVIEW_LIMITS.maximumRegions)
    expect(
      regions.every(
        ({ terrain }) =>
          terrain.cells.length <= TERRAIN_PREVIEW_LIMITS.maximumCellsPerRegion,
      ),
    ).toBe(true)
    expect(
      regions.reduce((total, region) => total + region.terrain.cells.length, 0),
    ).toBeLessThan(cells.length)
  })

  it('returns the same sorted terrain cells from spatial buckets as a full scan', () => {
    const cells = Array.from({ length: TERRAIN_LIMITS.maximumCells }, (_, index) => ({
      column: (index % 200) * 2 - 170,
      row: Math.floor(index / 200) * 2 - 35,
    }))
    const dirtyCells = cells.filter((_, index) => index % 71 === 0)
    const candidate = preview(cells, dirtyCells)

    for (const region of buildTerrainPreviewRegions(candidate)) {
      expect(region.terrain.cells).toEqual(
        candidate.baseTerrain.cells.filter(
          (cell) =>
            cell.column >= region.terrainBounds.minimumColumn &&
            cell.column <= region.terrainBounds.maximumColumn &&
            cell.row >= region.terrainBounds.minimumRow &&
            cell.row <= region.terrainBounds.maximumRow,
        ),
      )
    }
  })

  it('derives changed road-grade segments from canonical candidate geometry', () => {
    const service = new TrackGeometryService()
    const points = [
      { x: -180, y: 16, surface: 'street' as const },
      { x: 180, y: 16, surface: 'street' as const },
      { x: 360, y: 180, surface: 'street' as const },
    ]
    const candidate = preview(
      Array.from({ length: 8 }, (_, column) => ({ column, row: 0 })),
    )
    const region = buildTerrainPreviewRegions(candidate)[0]
    if (!region) throw new Error('Expected a terrain preview region')
    const committed = service.get({
      points,
      terrain: normalizeTerrain({ cells: [] }),
    }).path
    const changed = service.get({
      points,
      terrain: region.terrain,
    }).path

    const segments = buildTerrainPreviewRoadSegments(
      committed,
      changed,
      region.bounds,
    )

    expect(segments.length).toBeGreaterThan(0)
    expect(
      segments.every(
        ({ gradeDelta, heightDelta }) =>
          Math.abs(gradeDelta) > 0.000_1 ||
          Math.abs(heightDelta) > 0.000_1,
      ),
    ).toBe(true)
  })

  it('keeps truncated context boundaries outside the dirty impact window', () => {
    const service = new TrackGeometryService()
    const points = [
      { x: -800, y: 16, surface: 'street' as const },
      { x: 800, y: 16, surface: 'street' as const },
    ]
    const terrain = normalizeTerrain({
      cells: Array.from({ length: 41 * 9 }, (_, index) => ({
        column: (index % 41) - 20,
        row: Math.floor(index / 41) - 4,
        kind: 'hill',
      })),
    })
    const candidate = impactPreview(terrain, [{ column: 0, row: 0 }], [{ column: 0, row: 0 }], 'hill')
    const region = buildTerrainPreviewRegions(candidate)[0]
    if (!region) throw new Error('Expected a terrain preview region')
    const full = service.get({ points, terrain }).path
    const windowed = service.get({ points, terrain: region.terrain }).path

    expect(
      buildTerrainPreviewRoadSegments(full, windowed, region.bounds),
    ).toEqual([])
  })

  it('renders candidate contours, slopes, and changed road grades', () => {
    const service = new TrackGeometryService()
    const points = [
      { x: -180, y: 16, surface: 'street' as const },
      { x: 180, y: 16, surface: 'street' as const },
      { x: 360, y: 180, surface: 'street' as const },
    ]
    const candidate = preview(
      Array.from({ length: 8 }, (_, column) => ({ column, row: 0 })),
    )
    const region = buildTerrainPreviewRegions(candidate)[0]
    if (!region) throw new Error('Expected a terrain preview region')
    const committed = service.get({
      points,
      terrain: normalizeTerrain({ cells: [] }),
    }).path
    const changed = service.get({ points, terrain: region.terrain }).path
    const road = buildTerrainPreviewRoadSegments(
      committed,
      changed,
      region.bounds,
    )
    const graphics = {
      fillStyle: vi.fn(),
      lineStyle: vi.fn(),
      fillTriangle: vi.fn(),
      lineBetween: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      strokePath: vi.fn(),
    }

    renderTerrainImpactPreview(
      graphics as never,
      changed.terrainSurface,
      road,
      { night: false,
      bounds: region.bounds },
    )

    expect(graphics.fillTriangle).toHaveBeenCalled()
    expect(graphics.lineBetween.mock.calls.length).toBeGreaterThan(road.length)
    expect(
      graphics.fillTriangle.mock.calls.every(
        ([x1, y1, x2, y2, x3, y3]) =>
          Math.max(x1, x2, x3) >= region.bounds.left &&
          Math.min(x1, x2, x3) <= region.bounds.right &&
          Math.max(y1, y2, y3) >= region.bounds.top &&
          Math.min(y1, y2, y3) <= region.bounds.bottom,
      ),
    ).toBe(true)
  })
})
