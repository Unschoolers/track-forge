import type { TerrainBrushRadius } from '@/domain/config'
import type { TerrainBrushKind, TerrainCell, TerrainMap, Vector2 } from '@/domain/model'
import type { TerrainCellCoordinate } from '@/domain/terrain/terrainField'

export interface TerrainCellPreview {
  readonly revision: number
  readonly position: Vector2
  readonly radius: TerrainBrushRadius
  readonly cells: readonly TerrainCellCoordinate[]
  readonly dirtyCells: readonly TerrainCellCoordinate[]
  readonly kind: TerrainBrushKind
}

export type TerrainPreviewDraft = Omit<TerrainCellPreview, 'cells'>

export interface TerrainImpactPreview extends TerrainCellPreview {
  readonly baseTerrain: TerrainMap
  readonly baseCellsByBucket: ReadonlyMap<string, readonly TerrainCell[]>
  readonly changedCellsByBucket: ReadonlyMap<string, readonly TerrainCellCoordinate[]>
}

export const TERRAIN_PREVIEW_BUCKET_SPAN = 8

export function terrainPreviewBucketKey(column: number, row: number): string {
  return `${Math.floor(column / TERRAIN_PREVIEW_BUCKET_SPAN)}:${Math.floor(row / TERRAIN_PREVIEW_BUCKET_SPAN)}`
}

export interface TerrainStroke {
  readonly kind: TerrainBrushKind
  readonly radius: TerrainBrushRadius
  readonly baseTerrain: TerrainMap
  readonly baseCellsByKey: ReadonlyMap<string, TerrainCell>
  baseCellsByBucket: ReadonlyMap<string, readonly TerrainCell[]> | undefined
  readonly cellsByKey: Map<string, TerrainCellCoordinate>
  readonly changedCellsByBucket: Map<string, TerrainCellCoordinate[]>
  candidateCellCount: number
  lastWorld: Vector2 | undefined
  revision: number
  rejected: boolean
  sparseCells: { readonly revision: number; readonly cells: readonly TerrainCellCoordinate[] } | undefined
  preview: TerrainPreviewDraft | undefined
}

export function indexTerrainCells(cells: readonly TerrainCell[]): ReadonlyMap<string, readonly TerrainCell[]> {
  const buckets = new Map<string, TerrainCell[]>()
  for (const cell of cells) {
    const key = terrainPreviewBucketKey(cell.column, cell.row)
    const bucket = buckets.get(key)
    if (bucket) bucket.push(cell)
    else buckets.set(key, [cell])
  }
  return buckets
}
