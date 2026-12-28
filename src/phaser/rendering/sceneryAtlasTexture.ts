import { filterStaticWorldTexture } from './staticWorldFiltering'
import type Phaser from 'phaser'
import { getSnowDepositArt } from '@/presentation/environments/meadowBitmapArt'
import type { SurfaceWeathering } from '@/domain/race/weather'
import { applyMaterial, type SnowDepositTransform } from '@/presentation/surfaceMaterial'
import { createRainRandom } from '@/presentation/raceWeather'
import { getSceneryAtlas, SCENERY_SPRITE_SIZE, type SceneryAtlasSource, type ScenerySpriteKind } from '@/presentation/environments/sceneryBitmapArt'

export interface SceneryFrame {
  readonly key: string
  readonly frame: string
}

/** Transform the same procedural snow material, not the authored sprite. */
export function snowSceneryTransform(index: number): SnowDepositTransform {
  const random = createRainRandom(0x9e3779b9 ^ 0x85ebca6b ^ Math.imul(index + 1, 0xc2b2ae35))
  return {
    angle: random() * Math.PI * 2,
    offsetX: (random() - .5) * .26,
    offsetY: (random() - .5) * .26,
    opacity: .64 + random() * .36,
  }
}

/** Register each environment/lighting sheet once using Phaser's native
 * named texture frames. All its sprites share the same GPU texture. */
export function registerSceneryAtlas(scene: Phaser.Scene, atlas: SceneryAtlasSource, night: boolean, material: SurfaceWeathering = 'none'): string {
  const key = `trackforge-scenery-atlas-${atlas.id}-${night ? 'night' : 'day'}${material === 'none' ? '' : `-${material}`}`
  if (scene.textures.exists(key)) return key
  // Normal relief and rim tint are baked into the shipped sheets offline.
  const baked = material === 'none' ? atlas.source : weatheredAtlas(atlas, material, night)
  return registerAtlasFrames(scene, { ...atlas, source: baked }, key, SCENERY_SPRITE_SIZE)
}

export function registerAtlasFrames(scene: Phaser.Scene, atlas: SceneryAtlasSource, key: string, size: number): string {
  const { source } = atlas
  const texture = 'naturalWidth' in source
    ? scene.textures.addImage(key, source)
    : scene.textures.addCanvas(key, source)
  if (!texture) throw new Error(`Could not register scenery atlas ${atlas.id}`)
  try {
    if (size === SCENERY_SPRITE_SIZE) filterStaticWorldTexture(texture)
    atlas.kinds.forEach((kind, index) => {
      if (!texture.add(kind, 0, index % atlas.columns * size, Math.floor(index / atlas.columns) * size, size, size)) {
        throw new Error(`Could not register scenery frame ${kind}`)
      }
    })
  } catch (error) {
    scene.textures.remove(key)
    throw error
  }
  scene.events.once('shutdown', () => scene.textures.remove(key))
  return key
}

function weatheredAtlas(atlas: SceneryAtlasSource, material: SurfaceWeathering, night: boolean): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  const size = SCENERY_SPRITE_SIZE
  const height = Math.ceil(atlas.kinds.length / atlas.columns) * size
  canvas.width = atlas.columns * size
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error(`Could not create scenery material atlas ${atlas.id}`)
  context.drawImage(atlas.source, 0, 0)
  context.globalCompositeOperation = 'source-atop'
  for (const [index] of atlas.kinds.entries()) {
    applyMaterial(context, material, {
      x: index % atlas.columns * size, y: Math.floor(index / atlas.columns) * size, width: size, height: size,
    }, { night, surface: 'prop', ...(material === 'snow' ? { snowTransform: snowSceneryTransform(index), snowImage: getSnowDepositArt() } : {}) })
  }
  return canvas
}

export function registerSceneryFrame(scene: Phaser.Scene, kind: ScenerySpriteKind, night: boolean, material: SurfaceWeathering = 'none'): SceneryFrame | undefined {
  const atlas = getSceneryAtlas(kind, night)
  return atlas ? { key: registerSceneryAtlas(scene, atlas, night, material), frame: kind } : undefined
}
