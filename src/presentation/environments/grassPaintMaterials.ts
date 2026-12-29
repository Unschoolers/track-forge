import { textureMaterialsForEnvironment, type GrassMaterial } from '@/domain/track/texturePaint'
import { bakeGroundSun, DEFAULT_GROUND_SUN } from '@/phaser/rendering/groundSunBake'
import dryGrass from '@/assets/environments/meadow/dry-grass.webp?url&no-inline'
import dryGrassNormal from '@/assets/normal-maps/environments/meadow/dry-grass.png?url&no-inline'
import soil from '@/assets/environments/meadow/soil.webp?url&no-inline'
import soilNormal from '@/assets/normal-maps/environments/meadow/soil.png?url&no-inline'
import gravel from '@/assets/environments/meadow/gravel.webp?url&no-inline'
import gravelNormal from '@/assets/normal-maps/environments/meadow/gravel.png?url&no-inline'
import concrete from '@/assets/environments/cityscape/concrete.webp?url&no-inline'
import concreteNormal from '@/assets/normal-maps/environments/cityscape/concrete.png?url&no-inline'
import stone from '@/assets/environments/cityscape/brick-paving.webp?url&no-inline'
import stoneNormal from '@/assets/normal-maps/environments/cityscape/brick-paving.png?url&no-inline'
import asphalt from '@/assets/environments/cityscape/service-asphalt.webp?url&no-inline'
import asphaltNormal from '@/assets/normal-maps/environments/cityscape/service-asphalt.png?url&no-inline'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'

const meadowSources = {
  0: { diffuse: dryGrass, normal: dryGrassNormal },
  1: { diffuse: soil, normal: soilNormal },
  2: { diffuse: gravel, normal: gravelNormal },
} satisfies Record<GrassMaterial, { diffuse: string; normal: string }>

const citySources = {
  0: { diffuse: concrete, normal: concreteNormal },
  1: { diffuse: stone, normal: stoneNormal },
  2: { diffuse: asphalt, normal: asphaltNormal },
} satisfies typeof meadowSources

interface Material {
  readonly diffuse: HTMLImageElement
  readonly normal: HTMLImageElement
  sunlit?: HTMLCanvasElement
}

const palettes = {
  grass: { sources: meadowSources, loaded: new Map<GrassMaterial, Material>() },
  cityscape: { sources: citySources, loaded: new Map<GrassMaterial, Material>() },
  desert: undefined,
  'kids-room': undefined,
} satisfies Record<TrackEnvironmentId, { sources: typeof meadowSources; loaded: Map<GrassMaterial, Material> } | undefined>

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
