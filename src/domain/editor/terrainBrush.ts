import type { TerrainBrushKind } from '@/domain/model'

export const TERRAIN_BRUSH_MODES = [
  'level-1',
  'level-2',
  // Legacy editor snapshots can still carry these two modes.
  'raise',
  'lower',
  'water',
  'ground',
] as const

export type TerrainBrushMode = (typeof TERRAIN_BRUSH_MODES)[number]

/** Maps explicit editor selections to absolute terrain paint values. */
export function terrainBrushKindForMode(
  mode: TerrainBrushMode,
): TerrainBrushKind {
  switch (mode) {
    case 'raise':
    case 'level-1':
      return 'hill'
    case 'level-2':
      return 'hill2'
    case 'water':
      return 'water'
    case 'lower':
    case 'ground':
      return 'ground'
  }
}
