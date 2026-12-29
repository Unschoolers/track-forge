import type { TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import type { ElevationMaterial } from './elevationMaterials'
import { MATERIAL_CELLS } from './environmentPolishAtlas'

export type OutdoorHillSwatch = 'ground' | 'face' | 'summit'
export type KidsRoomHillSwatch = 'paper' | 'pages' | 'walnut' | 'rim'
type HillSwatch<Environment extends TrackEnvironmentId> = Environment extends 'kids-room'
  ? KidsRoomHillSwatch
  : OutdoorHillSwatch
type HillMaterialReference<Environment extends TrackEnvironmentId> = Pick<ElevationMaterial<HillSwatch<Environment>>, 'plateau' | 'slope'>

type WaterMaterialReference<Environment extends TrackEnvironmentId> = Environment extends 'grass'
  ? { readonly sheet: 'meadowWater'; readonly cell: readonly [0, 0] }
  : { readonly sheet: 'water'; readonly cell: (typeof MATERIAL_CELLS)[Environment] }

interface TerrainMaterialReferences<Environment extends TrackEnvironmentId> {
  readonly level1: HillMaterialReference<Environment>
  readonly level2: HillMaterialReference<Environment>
  readonly water: WaterMaterialReference<Environment>
}

const OUTDOOR_LEVEL_1 = { plateau: 'ground', slope: 'face' } as const
const OUTDOOR_LEVEL_2 = { plateau: 'summit', slope: 'face' } as const

/** These references select the owning theme's existing bitmap swatches. */
export const TERRAIN_MATERIAL_REFERENCES = {
  grass: {
    level1: OUTDOOR_LEVEL_1,
    level2: OUTDOOR_LEVEL_2,
    water: { sheet: 'meadowWater', cell: [0, 0] },
  },
  cityscape: {
    level1: OUTDOOR_LEVEL_1,
    level2: OUTDOOR_LEVEL_2,
    water: { sheet: 'water', cell: MATERIAL_CELLS.cityscape },
  },
  desert: {
    level1: OUTDOOR_LEVEL_1,
    level2: OUTDOOR_LEVEL_2,
    water: { sheet: 'water', cell: MATERIAL_CELLS.desert },
  },
  'kids-room': {
    level1: { plateau: 'paper', slope: 'pages' },
    level2: { plateau: 'walnut', slope: 'rim' },
    water: { sheet: 'water', cell: MATERIAL_CELLS['kids-room'] },
  },
} as const satisfies { readonly [Environment in TrackEnvironmentId]: TerrainMaterialReferences<Environment> }
