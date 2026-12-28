import { GRASS_MATERIALS, type GrassMaterial } from '@/domain/track/texturePaint'
import { bakeGroundSun, DEFAULT_GROUND_SUN } from '@/phaser/rendering/groundSunBake'
import dryGrass from '@/assets/environments/meadow/dry-grass.webp?url&no-inline'
import dryGrassNormal from '@/assets/normal-maps/environments/meadow/dry-grass.png?url&no-inline'
import soil from '@/assets/environments/meadow/soil.webp?url&no-inline'
import soilNormal from '@/assets/normal-maps/environments/meadow/soil.png?url&no-inline'
import gravel from '@/assets/environments/meadow/gravel.webp?url&no-inline'
import gravelNormal from '@/assets/normal-maps/environments/meadow/gravel.png?url&no-inline'
import concrete from '@/assets/environments/cityscape/concrete.webp?url&no-inline'
import concreteNormal from '@/assets/normal-maps/environments/cityscape/concrete.png?url&no-inline'
import brick from '@/assets/environments/cityscape/brick-paving.webp?url&no-inline'
import brickNormal from '@/assets/normal-maps/environments/cityscape/brick-paving.png?url&no-inline'
import asphalt from '@/assets/environments/cityscape/service-asphalt.webp?url&no-inline'
import asphaltNormal from '@/assets/normal-maps/environments/cityscape/service-asphalt.png?url&no-inline'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'

const sources = {
  0: { diffuse: dryGrass, normal: dryGrassNormal },
  1: { diffuse: soil, normal: soilNormal },
  2: { diffuse: gravel, normal: gravelNormal },
} satisfies Record<GrassMaterial, { diffuse: string; normal: string }>

const citySources = {
  0: { diffuse: concrete, normal: concreteNormal },
  1: { diffuse: brick, normal: brickNormal },
  2: { diffuse: asphalt, normal: asphaltNormal },
} satisfies typeof sources

interface Material {
  readonly diffuse: HTMLImageElement
  readonly normal: HTMLImageElement
  sunlit?: HTMLCanvasElement
}

const materials = new Map<GrassMaterial, Material>()
const cityMaterials = new Map<GrassMaterial, Material>()

type LoadImage = (url: string) => Promise<HTMLImageElement>

async function loadMaterials(loadImage: LoadImage, sourceById: typeof sources, target: Map<GrassMaterial, Material>): Promise<void> {
  await Promise.all(GRASS_MATERIALS.map(async ({ id }) => {
    const source = sourceById[id]
    const [diffuse, normal] = await Promise.all([loadImage(source.diffuse), loadImage(source.normal)])
    target.set(id, { diffuse, normal })
  }))
}

export function loadGrassPaintMaterials(loadImage: LoadImage): Promise<void> {
  return loadMaterials(loadImage, sources, materials)
}

export function loadCityPaintMaterials(loadImage: LoadImage): Promise<void> {
  return loadMaterials(loadImage, citySources, cityMaterials)
}

// Shared world-aligned sunlight, once per used material. Night applies its
// own palette to the diffuse without a directional daylight contribution.
export function grassPaintMaterial(id: GrassMaterial, sunlit: boolean) {
  return environmentPaintMaterial(id, sunlit, 'grass')
}

export function environmentPaintMaterial(id: GrassMaterial, sunlit: boolean, environment: TrackEnvironmentId) {
  const material = (environment === 'cityscape' ? cityMaterials : materials).get(id)
  if (!material) throw new Error(`Missing ground paint material ${id}`)
  if (!sunlit) return material.diffuse
  material.sunlit ??= bakeGroundSun(material.diffuse, material.normal, DEFAULT_GROUND_SUN)
  return material.sunlit
}
