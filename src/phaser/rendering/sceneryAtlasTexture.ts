import type Phaser from 'phaser'
import type { SurfaceWeathering } from '@/domain/race/weather'
import { applyMaterial } from '@/presentation/surfaceMaterial'
import { getSceneryAtlas, SCENERY_SPRITE_SIZE, type SceneryAtlasSource, type ScenerySpriteKind } from '@/presentation/environments/sceneryBitmapArt'

export interface SceneryFrame {
  readonly key: string
  readonly frame: ScenerySpriteKind
}

/** Register each environment/lighting sheet once using Phaser's native
 * named texture frames. All its sprites share the same GPU texture. */
export function registerSceneryAtlas(scene: Phaser.Scene, atlas: SceneryAtlasSource, night: boolean, material: SurfaceWeathering = 'none'): string {
  const key = `trackforge-scenery-atlas-${atlas.id}-${night ? 'night' : 'day'}${material === 'none' ? '' : '-' + material}`
  if (scene.textures.exists(key)) return key
  const source = material === 'none' ? atlas.source : weatheredAtlas(atlas, material, night)
  const texture = 'naturalWidth' in source
    ? scene.textures.addImage(key, source)
    : scene.textures.addCanvas(key, source)
  if (!texture) throw new Error(`Could not register scenery atlas ${atlas.id}`)
  const size = SCENERY_SPRITE_SIZE
  try {
    atlas.kinds.forEach((kind, index) => {
      if (!texture.add(kind, 0, index % atlas.columns * size, Math.floor(index / atlas.columns) * size, size, size)) {
        throw new Error(`Could not register scenery frame ${kind}`)
      }
    })
  } catch (error) {
    scene.textures.remove(key)
    throw error
  }
  return key
}

function weatheredAtlas(atlas: SceneryAtlasSource, material: SurfaceWeathering, night: boolean): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  const size = SCENERY_SPRITE_SIZE
  canvas.width = atlas.columns * size
  canvas.height = Math.ceil(atlas.kinds.length / atlas.columns) * size
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Could not create scenery material atlas ' + atlas.id)
  context.drawImage(atlas.source, 0, 0)
  context.globalCompositeOperation = 'source-atop'
  for (const [index] of atlas.kinds.entries()) {
    applyMaterial(context, material, {
      x: index % atlas.columns * size, y: Math.floor(index / atlas.columns) * size, width: size, height: size,
    }, { night, surface: 'prop' })
  }
  return canvas
}

export function registerSceneryFrame(scene: Phaser.Scene, kind: ScenerySpriteKind, night: boolean, material: SurfaceWeathering = 'none'): SceneryFrame | undefined {
  const atlas = getSceneryAtlas(kind, night)
  return atlas ? { key: registerSceneryAtlas(scene, atlas, night, material), frame: kind } : undefined
}
