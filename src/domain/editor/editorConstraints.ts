import type { TerrainMap, Tree } from '@/domain/model'
import { terrainKindAt } from '@/domain/terrain/terrainField'

export type EditorRejectionCode =
  | 'road-too-long'
  | 'invalid-split'
  | 'invalid-tree-position'
  | 'invalid-scenery-position'
  | 'scenery-capacity'
  | 'tree-in-water'
  | 'terrain-coordinate-bounds'
  | 'terrain-capacity'
  | 'texture-capacity'
  | 'texture-bounds'
  | 'expand-terrain-bounds'
  | 'expand-terrain-capacity'
  | 'expand-texture-bounds'
  | 'expand-texture-capacity'
  | 'zone-capacity'
  | 'zone-bounds'
  | 'invalid-zones'
  | 'expand-zone-bounds'
  | 'expand-zone-capacity'

export interface EditorCommandRejection {
  readonly code: EditorRejectionCode
  readonly message: string
}

export const ROAD_LENGTH_REJECTION: EditorCommandRejection = {
  code: 'road-too-long',
  message: 'The edit would make the road too long.',
}

export function treePlacementRejection(
  terrain: TerrainMap,
  tree: Tree,
): EditorCommandRejection | null {
  if (!Number.isFinite(tree.x) || !Number.isFinite(tree.y)) {
    return {
      code: 'invalid-tree-position',
      message: 'Trees require a valid map position.',
    }
  }
  return terrainKindAt(terrain, tree) === 'water'
    ? {
        code: 'tree-in-water',
        message: 'Trees cannot be placed in water.',
      }
    : null
}

export const TERRAIN_CAPACITY_REJECTION: EditorCommandRejection = {
  code: 'terrain-capacity',
  message:
    'Terrain stroke cancelled: the map cannot exceed 20,000 authored cells.',
}

export const TERRAIN_COORDINATE_BOUNDS_REJECTION: EditorCommandRejection = {
  code: 'terrain-coordinate-bounds',
  message: 'Terrain stroke cancelled: the brush crossed the map boundary.',
}

export const EXPAND_TERRAIN_BOUNDS_REJECTION: EditorCommandRejection = {
  code: 'expand-terrain-bounds',
  message:
    'Expand cancelled: transformed terrain would exceed the map boundary.',
}

export const EXPAND_TERRAIN_CAPACITY_REJECTION: EditorCommandRejection = {
  code: 'expand-terrain-capacity',
  message:
    'Expand cancelled: transformed terrain would exceed 20,000 authored cells.',
}

export const INVALID_SCENERY_POSITION_REJECTION: EditorCommandRejection = {
  code: 'invalid-scenery-position',
  message: 'Scenery requires a valid position within the map boundary.',
}

export const SCENERY_CAPACITY_REJECTION: EditorCommandRejection = {
  code: 'scenery-capacity',
  message: 'The map cannot exceed 256 scenery items.',
}


export const TEXTURE_CAPACITY_REJECTION: EditorCommandRejection = {
  code: 'texture-capacity',
  message: 'Texture stroke cancelled. Erase some existing texture before painting a new area.',
}

export const TEXTURE_BOUNDS_REJECTION: EditorCommandRejection = {
  code: 'texture-bounds',
  message: 'Texture stroke cancelled because the brush crossed the map boundary.',
}

export const EXPAND_TEXTURE_CAPACITY_REJECTION: EditorCommandRejection = {
  code: 'expand-texture-capacity',
  message: 'Expand cancelled. Erase some texture before expanding the track.',
}

export const EXPAND_TEXTURE_BOUNDS_REJECTION: EditorCommandRejection = {
  code: 'expand-texture-bounds',
  message: 'Expand cancelled because the texture would cross the map boundary.',
}

export const ZONE_CAPACITY_REJECTION: EditorCommandRejection = {
  code: 'zone-capacity',
  message: 'Scenery zone stroke cancelled. Erase part of a zone before painting a new area.',
}

export const ZONE_BOUNDS_REJECTION: EditorCommandRejection = {
  code: 'zone-bounds',
  message: 'Scenery zone stroke cancelled because the brush crossed the map boundary.',
}

export const INVALID_ZONES_REJECTION: EditorCommandRejection = {
  code: 'invalid-zones',
  message: 'Scenery zone stroke cancelled because it contains invalid cells.',
}

export const EXPAND_ZONE_CAPACITY_REJECTION: EditorCommandRejection = {
  code: 'expand-zone-capacity',
  message: 'Expand cancelled. Erase part of a scenery zone before expanding the track.',
}

export const EXPAND_ZONE_BOUNDS_REJECTION: EditorCommandRejection = {
  code: 'expand-zone-bounds',
  message: 'Expand cancelled because the scenery zones would cross the map boundary.',
}
