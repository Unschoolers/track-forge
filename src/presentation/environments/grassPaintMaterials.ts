import { GRASS_MATERIALS, type GrassMaterial } from '@/domain/track/texturePaint'
import { bakeGroundSun, DEFAULT_GROUND_SUN } from '@/phaser/rendering/groundSunBake'
import dryGrass from '@/assets/environments/meadow/dry-grass.webp?url&no-inline'
import dryGrassNormal from '@/assets/normal-maps/environments/meadow/dry-grass.png?url&no-inline'
import soil from '@/assets/environments/meadow/soil.webp?url&no-inline'
import soilNormal from '@/assets/normal-maps/environments/meadow/soil.png?url&no-inline'
import gravel from '@/assets/environments/meadow/gravel.webp?url&no-inline'
import gravelNormal from '@/assets/normal-maps/environments/meadow/gravel.png?url&no-inline'

const sources = {
  0: { diffuse: dryGrass, normal: dryGrassNormal },
  1: { diffuse: soil, normal: soilNormal },
  2: { diffuse: gravel, normal: gravelNormal },
} satisfies Record<GrassMaterial, { diffuse: string; normal: string }>

interface Material {
  readonly diffuse: HTMLImageElement
  readonly normal: HTMLImageElement
  sunlit?: HTMLCanvasElement
}

const materials = new Map<GrassMaterial, Material>()

export async function loadGrassPaintMaterials(loadImage: (url: string) => Promise<HTMLImageElement>): Promise<void> {
  await Promise.all(GRASS_MATERIALS.map(async ({ id }) => {
    const source = sources[id]
    const [diffuse, normal] = await Promise.all([loadImage(source.diffuse), loadImage(source.normal)])
    materials.set(id, { diffuse, normal })
  }))
}

// Shared world-aligned sunlight, once per used material. Night applies its
// own palette to the diffuse without a directional daylight contribution.
export function grassPaintMaterial(id: GrassMaterial, sunlit: boolean) {
  const material = materials.get(id)
  if (!material) throw new Error(`Missing ground paint material ${id}`)
  if (!sunlit) return material.diffuse
  material.sunlit ??= bakeGroundSun(material.diffuse, material.normal, DEFAULT_GROUND_SUN)
  return material.sunlit
}
