// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { environmentPaintMaterial, loadCityPaintMaterials, loadDesertPaintMaterials, loadGrassPaintMaterials, loadKidsRoomPaintMaterials } from '@/presentation/environments/grassPaintMaterials'
import { environmentContract } from '../../qa/visual/environmentContract'
import { SCENERY_KINDS_BY_ENVIRONMENT } from '@/domain/track/trackEnvironment'

it('resolves each paint lane only for environments with their own loaded material catalog', async () => {
  const load = async (url: string) => {
    const image = document.createElement('img')
    image.src = url
    return image
  }
  const loaders = [loadGrassPaintMaterials, loadCityPaintMaterials, loadDesertPaintMaterials, loadKidsRoomPaintMaterials]
  await Promise.all(loaders.map(loadMaterials => loadMaterials(load)))
  const assets = new Set<string>()
  for (const id of Object.keys(SCENERY_KINDS_BY_ENVIRONMENT)) {
    const { materials, environment } = environmentContract(id)
    if (!materials.length) {
      expect(() => environmentPaintMaterial(0, false, environment)).toThrow(environment)
      continue
    }
    for (const { id } of materials) {
      const image = environmentPaintMaterial(id, false, environment)
      if (!(image instanceof HTMLImageElement)) throw new Error('Expected the unlit material source')
      expect(assets.has(image.src), `${environment} reuses another paint source`).toBe(false)
      assets.add(image.src)
    }
  }
})
