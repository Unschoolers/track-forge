import type { TrackEnvironmentId } from './trackEnvironmentId.js'

/** Stable wire contract. Each sample holds a material in bits 4–5 and coverage
 * in bits 0–3. Zero has one canonical representation, A. Row-major, top first. */
export const PAINT_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
export const MAX_PAINT_CHUNKS = 128
export const PAINT_GRID = 32
export const PAINT_TILE_SIZE = 256
export const GRASS_MATERIALS = [
  { id: 0, label: 'Dry grass' }, { id: 1, label: 'Soil' }, { id: 2, label: 'Gravel' },
] as const
export const CITY_TEXTURE_MATERIALS = [
  { id: 0, label: 'Concrete' }, { id: 1, label: 'Old stone' }, { id: 2, label: 'Weathered asphalt' },
] as const
export const DESERT_TEXTURE_MATERIALS = [
  { id: 0, label: 'Red sandstone' }, { id: 1, label: 'Oasis grass' }, { id: 2, label: 'Casino terrazzo' },
] as const

export const KIDS_TEXTURE_MATERIALS = [
  { id: 0, label: 'Hardwood' }, { id: 1, label: 'Wool' }, { id: 2, label: 'Quilt' },
] as const

type TextureMaterialChoice = { readonly id: GrassMaterial; readonly label: string }
const NO_TEXTURE_MATERIALS: readonly TextureMaterialChoice[] = []

export function textureMaterialsForEnvironment(environmentId: TrackEnvironmentId | undefined): readonly TextureMaterialChoice[] {
  if (environmentId === 'grass') return GRASS_MATERIALS
  if (environmentId === 'cityscape') return CITY_TEXTURE_MATERIALS
  if (environmentId === 'desert') return DESERT_TEXTURE_MATERIALS
  if (environmentId === 'kids-room') return KIDS_TEXTURE_MATERIALS
  return NO_TEXTURE_MATERIALS
}

export const ERASE_TEXTURE = 3
const DEFAULT_RADIUS = 64
export const TEXTURE_SIZES = [
  { radius: 32, label: 'S' }, { radius: DEFAULT_RADIUS, label: 'M' },
  { radius: 112, label: 'L' }, { radius: 176, label: 'XL' },
] as const
export const PAINT_SAMPLES = PAINT_GRID * PAINT_GRID
export const COVERAGE_BITS = 4
export const MAX_COVERAGE = (1 << COVERAGE_BITS) - 1
export type GrassMaterial = typeof GRASS_MATERIALS[number]['id']

export interface TextureChunk {
  readonly x: number
  readonly y: number
  readonly data: string
}
export type TexturePaint = readonly TextureChunk[]
export interface TextureBrush {
  /** Material IDs 0–2 belong to the selected environment; 3 always erases. */
  readonly material: GrassMaterial | typeof ERASE_TEXTURE
  readonly radius: number
  readonly opacity: number
}
export const DEFAULT_TEXTURE_BRUSH: TextureBrush = { material: 0, radius: DEFAULT_RADIUS, opacity: 1 }
export const MAX_PAINT_TILE_INDEX = 39063
