import { textureMaterialsForEnvironment, type GrassMaterial } from '@/domain/track/texturePaint'
import { bakeGroundSun, DEFAULT_GROUND_SUN } from '@/phaser/rendering/groundSunBake'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { CITY_PAINT } from './cityscape/paint'
import { DESERT_PAINT } from './desert/paint'
import { KIDS_ROOM_PAINT } from './kidsRoom/paint'
import { MEADOW_PAINT } from './meadow/paint'
import type { PaintSources } from './types'

interface Material {
  readonly diffuse: HTMLImageElement
  readonly normal: HTMLImageElement
  sunlit?: HTMLCanvasElement
}

const palettes = {
  grass: { sources: MEADOW_PAINT, loaded: new Map<GrassMaterial, Material>() },
  cityscape: { sources: CITY_PAINT, loaded: new Map<GrassMaterial, Material>() },
  desert: { sources: DESERT_PAINT, loaded: new Map<GrassMaterial, Material>() },
  'kids-room': { sources: KIDS_ROOM_PAINT, loaded: new Map<GrassMaterial, Material>() },
} satisfies Record<TrackEnvironmentId, { sources: PaintSources; loaded: Map<GrassMaterial, Material> } | undefined>

type LoadImage = (url: string) => Promise<HTMLImageElement>

async function loadMaterials(loadImage: LoadImage, environment: TrackEnvironmentId): Promise<void> {
  const palette = palettes[environment]
  if (!palette) throw new Error(`No ground paint palette for ${environment}`)
  await Promise.all(textureMaterialsForEnvironment(environment).map(async ({ id }) => {
    const source = palette.sources[id]
    const [diffuse, normal] = await Promise.all([loadImage(source.diffuse), loadImage(source.normal)])
    palette.loaded.set(id, { diffuse, normal })
  }))
}

export function loadGrassPaintMaterials(loadImage: LoadImage): Promise<void> {
  return loadMaterials(loadImage, 'grass')
}

export function loadCityPaintMaterials(loadImage: LoadImage): Promise<void> {
  return loadMaterials(loadImage, 'cityscape')
}

export function loadDesertPaintMaterials(loadImage: LoadImage): Promise<void> {
  return loadMaterials(loadImage, 'desert')
}

export function loadKidsRoomPaintMaterials(loadImage: LoadImage): Promise<void> {
  return loadMaterials(loadImage, 'kids-room')
}

// Shared world-aligned sunlight, once per used material. Night applies its
// own palette to the diffuse without a directional daylight contribution.
export function grassPaintMaterial(id: GrassMaterial, sunlit: boolean) {
  return environmentPaintMaterial(id, sunlit, 'grass')
}

export function environmentPaintMaterial(id: GrassMaterial, sunlit: boolean, environment: TrackEnvironmentId) {
  const material = palettes[environment]?.loaded.get(id)
  if (!material) throw new Error(`Missing ${environment} ground paint material ${id}`)
  if (!sunlit) return material.diffuse
  material.sunlit ??= bakeGroundSun(material.diffuse, material.normal, DEFAULT_GROUND_SUN)
  return material.sunlit
}
