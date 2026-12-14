import {
  TERRAIN_LIMITS,
  WORLD_ELEVATION,
  type TerrainBrushRadius,
} from '@/domain/config'
import { TERRAIN_KINDS, type TerrainBrushKind, type TerrainCell, type TerrainKind, type TerrainMap, type Vector2 } from '@/domain/model'

export interface TerrainCellCoordinate {
  readonly column: number
  readonly row: number
}

export type TerrainPaintPlan =
  | {
      readonly ok: true
      readonly terrain: TerrainMap
      readonly changedCells: readonly TerrainCellCoordinate[]
    }
  | {
      readonly ok: false
      readonly reason: 'coordinate-bounds' | 'maximum-cells'
    }

export type TerrainBrushCellPlan =
  | {
      readonly ok: true
      readonly cells: readonly TerrainCellCoordinate[]
    }
  | {
      readonly ok: false
      readonly reason: 'coordinate-bounds'
    }

export const EMPTY_TERRAIN: TerrainMap = {
  cellSize: WORLD_ELEVATION.cellSize,
  cells: [],
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : undefined
}

function coordinate(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  const normalized = Math.trunc(value)
  return normalized >= TERRAIN_LIMITS.minimumCoordinate &&
    normalized <= TERRAIN_LIMITS.maximumCoordinate
    ? normalized
    : undefined
}

function terrainKind(value: unknown): TerrainKind | undefined {
  return typeof value === 'string' && TERRAIN_KINDS.includes(value as TerrainKind)
    ? value as TerrainKind
    : undefined
}

function compareCells(left: TerrainCellCoordinate, right: TerrainCellCoordinate): number {
  return left.row - right.row || left.column - right.column
}

function asCoordinate(value: unknown): TerrainCellCoordinate | undefined {
  const item = record(value)
  if (!item) return undefined
  const column = coordinate(item.column)
  const row = coordinate(item.row)
  return column === undefined || row === undefined ? undefined : { column, row }
}

/** Creates a stable key for one normalized terrain-grid coordinate. */
export function terrainCellKey(cell: TerrainCellCoordinate): string {
  return `${cell.column}:${cell.row}`
}

/**
 * Keep three recently accessed immutable terrain revisions strongly retained,
 * even across a GC during a drag. Undo history can still reference older maps;
 * the bounded LRU evicts their derived indexes rather than pinning all edits.
 */
const TERRAIN_INDEX_CACHE_SIZE = 3
interface TerrainIndexes {
  readonly kinds: ReadonlyMap<string, TerrainKind>
  readonly levelTwoCells: ReadonlySet<string>
}
const terrainIndexes = new Map<TerrainMap, TerrainIndexes>()

export function terrainKindIndex(terrain: TerrainMap): ReadonlyMap<string, TerrainKind> {
  const cached = terrainIndexes.get(terrain)
  if (cached) {
    terrainIndexes.delete(terrain)
    terrainIndexes.set(terrain, cached)
    return cached.kinds
  }
  const kinds = new Map<string, TerrainKind>()
  const levelTwoCells = new Set<string>()
  for (const cell of terrain.cells) {
    const key = terrainCellKey(cell)
    kinds.set(key, cell.kind)
    if (cell.kind === 'hill' && cell.level === 2) levelTwoCells.add(key)
  }
  terrainIndexes.set(terrain, { kinds, levelTwoCells })
  if (terrainIndexes.size > TERRAIN_INDEX_CACHE_SIZE) {
    const oldest = terrainIndexes.keys().next().value
    if (oldest !== undefined) terrainIndexes.delete(oldest)
  }
  return kinds
}

/** Shares the bounded cell-index pass used by kind/material queries. */
export function terrainLevelTwoCellIndex(terrain: TerrainMap): ReadonlySet<string> {
  const cached = terrainIndexes.get(terrain)
  if (cached) return cached.levelTwoCells
  terrainKindIndex(terrain)
  const initialized = terrainIndexes.get(terrain)
  if (!initialized) throw new Error('Terrain cell index was not initialized')
  return initialized.levelTwoCells
}

/** Returns the authored kind at one finite world position, if any. */
export function terrainKindAt(
  terrain: TerrainMap,
  position: Vector2,
): TerrainKind | undefined {
  if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) {
    return undefined
  }
  const coordinate = {
    column: Math.floor(position.x / terrain.cellSize),
    row: Math.floor(position.y / terrain.cellSize),
  }
  return terrainKindIndex(terrain).get(terrainCellKey(coordinate))
}

/**
 * Converts untrusted persisted terrain into the canonical sparse field. Ground
 * is implicit, so invalid data and omitted cells never allocate grid storage.
 */
export function normalizeTerrain(value: unknown): TerrainMap {
  const input = record(value)
  const rawCells = input && Array.isArray(input.cells) ? input.cells : []
  const cellsByKey = new Map<string, TerrainCell>()

  for (const rawCell of rawCells) {
    const item = record(rawCell)
    if (!item) continue
    const position = asCoordinate(item)
    const kind = terrainKind(item.kind)
    if (!position || !kind) continue

    const key = terrainCellKey(position)
    if (
      !cellsByKey.has(key) &&
      cellsByKey.size >= TERRAIN_LIMITS.maximumCells
    ) {
      continue
    }
    cellsByKey.set(key, {
      ...position,
      kind,
      ...(kind === 'hill' && item.level === 2 ? { level: 2 as const } : {}),
    })
  }

  if (cellsByKey.size === 0) return EMPTY_TERRAIN
  return {
    cellSize: WORLD_ELEVATION.cellSize,
    cells: [...cellsByKey.values()].sort(compareCells),
  }
}

/**
 * Returns bounded grid cells whose world-space centers lie within a supported
 * circular editor brush. Iteration is row-then-column for deterministic input.
 */
export function cellsInBrush(
  center: Vector2,
  radius: number,
): readonly TerrainCellCoordinate[] {
  const plan = planTerrainCellsInBrush(center, radius)
  return plan.ok ? plan.cells : []
}

export function planTerrainCellsInBrush(
  center: Vector2,
  radius: number,
): TerrainBrushCellPlan {
  if (
    !Number.isFinite(center.x) ||
    !Number.isFinite(center.y) ||
    !TERRAIN_LIMITS.brushRadii.includes(radius as TerrainBrushRadius)
  ) {
    return { ok: false, reason: 'coordinate-bounds' }
  }

  const { cellSize } = WORLD_ELEVATION
  const halfCell = cellSize / 2
  const minimumColumn = Math.ceil(
    (center.x - radius - halfCell) / cellSize,
  )
  const maximumColumn = Math.floor(
    (center.x + radius - halfCell) / cellSize,
  )
  const minimumRow = Math.ceil((center.y - radius - halfCell) / cellSize)
  const maximumRow = Math.floor((center.y + radius - halfCell) / cellSize)
  if (
    minimumColumn < TERRAIN_LIMITS.minimumCoordinate ||
    maximumColumn > TERRAIN_LIMITS.maximumCoordinate ||
    minimumRow < TERRAIN_LIMITS.minimumCoordinate ||
    maximumRow > TERRAIN_LIMITS.maximumCoordinate
  ) {
    return { ok: false, reason: 'coordinate-bounds' }
  }
  const radiusSquared = radius * radius
  const cells: TerrainCellCoordinate[] = []

  for (let row = minimumRow; row <= maximumRow; row += 1) {
    for (let column = minimumColumn; column <= maximumColumn; column += 1) {
      const cellCenterX = column * cellSize + halfCell
      const cellCenterY = row * cellSize + halfCell
      const offsetX = cellCenterX - center.x
      const offsetY = cellCenterY - center.y
      if (offsetX * offsetX + offsetY * offsetY <= radiusSquared) {
        cells.push({ column, row })
      }
    }
  }
  return { ok: true, cells }
}

/**
 * Applies one immutable terrain brush. Existing terrain cells are retained by
 * reference whenever their kind is unchanged, and no-op strokes retain the
 * original terrain map for editor history and rendering caches.
 */
export function planTerrainPaint(
  terrain: TerrainMap,
  positions: readonly TerrainCellCoordinate[],
  kind: TerrainBrushKind,
): TerrainPaintPlan {
  if (positions.length === 0 ||
      (kind !== 'ground' && kind !== 'hill2' && !terrainKind(kind))) {
    return { ok: true, terrain, changedCells: [] }
  }

  const cellsByKey = new Map<string, TerrainCell>()
  for (const cell of terrain.cells) {
    cellsByKey.set(terrainCellKey(cell), cell)
  }

  let changed = false
  const changedCellsByKey = new Map<string, TerrainCellCoordinate>()
  for (const positionInput of positions) {
    const position = asCoordinate(positionInput)
    if (!position) {
      return { ok: false, reason: 'coordinate-bounds' }
    }
    const key = terrainCellKey(position)
    const result = applyTerrainPaintCell(cellsByKey, changedCellsByKey, key, position, kind)
    if (!result.ok) return result
    changed ||= result.changed
  }

  if (!changed) return { ok: true, terrain, changedCells: [] }
  return {
    ok: true,
    terrain:
      cellsByKey.size === 0
        ? EMPTY_TERRAIN
        : {
            cellSize: WORLD_ELEVATION.cellSize,
            cells: [...cellsByKey.values()].sort(compareCells),
          },
    changedCells: [...changedCellsByKey.values()].sort(compareCells),
  }
}

function applyTerrainPaintCell(
  cells: Map<string, TerrainCell>,
  changedCells: Map<string, TerrainCellCoordinate>,
  key: string,
  position: TerrainCellCoordinate,
  kind: TerrainBrushKind,
): { readonly ok: true; readonly changed: boolean } | { readonly ok: false; readonly reason: 'maximum-cells' } {
  const current = cells.get(key)
  if (kind === 'ground') {
    if (!current) return { ok: true, changed: false }
    cells.delete(key)
    changedCells.set(key, position)
    return { ok: true, changed: true }
  }
  const nextCell: TerrainCell = kind === 'hill2'
    ? { ...position, kind: 'hill', level: 2 }
    : { ...position, kind }
  if (current?.kind === nextCell.kind && current.level === nextCell.level) {
    return { ok: true, changed: false }
  }
  if (!current && cells.size >= TERRAIN_LIMITS.maximumCells) {
    return { ok: false, reason: 'maximum-cells' }
  }
  cells.set(key, nextCell)
  changedCells.set(key, position)
  return { ok: true, changed: true }
}

export function paintTerrain(
  terrain: TerrainMap,
  positions: readonly TerrainCellCoordinate[],
  kind: TerrainBrushKind,
): TerrainMap {
  const plan = planTerrainPaint(terrain, positions, kind)
  return plan.ok ? plan.terrain : terrain
}
