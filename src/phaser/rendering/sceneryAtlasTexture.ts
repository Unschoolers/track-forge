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

const SNOW_SLOTS = 4
type Position = { readonly x: number; readonly y: number }

function frameName(kind: ScenerySpriteKind, slot: number): string {
  return slot === 0 ? kind : `${kind}:snow-${slot}`
}

/** Stable world-position selection, independent of culling order and race RNG. */
export function snowSceneryFrame(kind: ScenerySpriteKind, position: Position): string {
  let hash = Math.imul(Math.round(position.x * 16), 0x85ebca6b) ^ Math.imul(Math.round(position.y * 16), 0xc2b2ae35)
  for (let i = 0; i < kind.length; i++) hash = Math.imul(hash ^ kind.charCodeAt(i), 0x01000193)
  hash = Math.imul(hash ^ (hash >>> 16), 0x7feb352d)
  return frameName(kind, (hash ^ (hash >>> 15)) >>> 0 & (SNOW_SLOTS - 1))
}

/** Transform the same procedural snow material, not the authored sprite. */
export function snowSceneryTransform(slot: number, index: number): SnowDepositTransform {
  const random = createRainRandom(0x9e3779b9 ^ Math.imul(slot + 1, 0x85ebca6b) ^ Math.imul(index + 1, 0xc2b2ae35))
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
  const source = material === 'none' ? atlas.source : weatheredAtlas(atlas, material, night)
  return registerAtlasFrames(scene, { ...atlas, source }, key, SCENERY_SPRITE_SIZE, material === 'snow' ? SNOW_SLOTS : 1)
}

export function registerAtlasFrames(scene: Phaser.Scene, atlas: SceneryAtlasSource, key: string, size: number, slots: number): string {
  const { source } = atlas
  const texture = 'naturalWidth' in source
    ? scene.textures.addImage(key, source)
    : scene.textures.addCanvas(key, source)
  if (!texture) throw new Error(`Could not register scenery atlas ${atlas.id}`)
  const rows = Math.ceil(atlas.kinds.length / atlas.columns)
  try {
    for (let slot = 0; slot < slots; slot++) {
      atlas.kinds.forEach((kind, index) => {
        if (!texture.add(frameName(kind, slot), 0, index % atlas.columns * size, (slot * rows + Math.floor(index / atlas.columns)) * size, size, size)) {
          throw new Error(`Could not register scenery frame ${kind}`)
        }
      })
    }
  } catch (error) {
    scene.textures.remove(key)
    throw error
  }
  return key
}

function weatheredAtlas(atlas: SceneryAtlasSource, material: SurfaceWeathering, night: boolean): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  const size = SCENERY_SPRITE_SIZE
  const height = Math.ceil(atlas.kinds.length / atlas.columns) * size
  const slots = material === 'snow' ? SNOW_SLOTS : 1
  canvas.width = atlas.columns * size
  canvas.height = height * slots
  const context = canvas.getContext('2d')
  if (!context) throw new Error(`Could not create scenery material atlas ${atlas.id}`)
  for (let slot = 0; slot < slots; slot++) {
    context.globalCompositeOperation = 'source-over'
    context.drawImage(atlas.source, 0, slot * height)
    context.globalCompositeOperation = 'source-atop'
    for (const [index] of atlas.kinds.entries()) {
      applyMaterial(context, material, {
        x: index % atlas.columns * size, y: slot * height + Math.floor(index / atlas.columns) * size, width: size, height: size,
      }, { night, surface: 'prop', ...(material === 'snow' ? { snowTransform: snowSceneryTransform(slot, index), snowImage: getSnowDepositArt() } : {}) })
    }
  }
  return canvas
}

export function registerSceneryFrame(scene: Phaser.Scene, kind: ScenerySpriteKind, night: boolean, material: SurfaceWeathering = 'none', position?: Position): SceneryFrame | undefined {
  const atlas = getSceneryAtlas(kind, night)
  return atlas ? { key: registerSceneryAtlas(scene, atlas, night, material), frame: material === 'snow' && position ? snowSceneryFrame(kind, position) : kind } : undefined
}
