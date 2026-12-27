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
const BLUE = 2
const ALPHA = 3
const CHANNELS = 4
const BYTE_MAX = 255
const RED_LUMA = .2126
const GREEN_LUMA = .7152
const BLUE_LUMA = .0722
const SCENERY_LIGHT_SAMPLE_OFFSET = 3
const SCENERY_ALPHA_LIGHT_WEIGHT = 0.55
const SCENERY_DETAIL_LIGHT_WEIGHT = 0.18
const SCENERY_BRIGHTNESS_RESPONSE = 0.16
const SCENERY_COLOR_SEPARATION = 0.12
type Position = { readonly x: number; readonly y: number }

function luminance(data: Uint8ClampedArray, index: number): number {
  return (data[index] ?? 0) * RED_LUMA + (data[index + 1] ?? 0) * GREEN_LUMA + (data[index + BLUE] ?? 0) * BLUE_LUMA
}

function sampleIndex(x: number, y: number, width: number): number {
  return (y * width + x) * CHANNELS
}

/** Bakes a restrained upper-left edge light and opposing crevice shade into
 * each transparent sprite cell. This runs only while the atlas is registered. */
export function shadeSceneryPixels(data: Uint8ClampedArray, width: number, height: number, cellSize: number): void {
  const source = data.slice()
  for (let y = 0; y < height; y++) {
    const cellTop = Math.floor(y / cellSize) * cellSize
    const cellBottom = Math.min(height - 1, cellTop + cellSize - 1)
    const northY = Math.max(cellTop, y - SCENERY_LIGHT_SAMPLE_OFFSET)
    const southY = Math.min(cellBottom, y + SCENERY_LIGHT_SAMPLE_OFFSET)
    for (let x = 0; x < width; x++) {
      const index = sampleIndex(x, y, width)
      const alpha = source[index + ALPHA] ?? 0
      if (alpha === 0) continue
      const cellLeft = Math.floor(x / cellSize) * cellSize
      const cellRight = Math.min(width - 1, cellLeft + cellSize - 1)
      const westX = Math.max(cellLeft, x - SCENERY_LIGHT_SAMPLE_OFFSET)
      const eastX = Math.min(cellRight, x + SCENERY_LIGHT_SAMPLE_OFFSET)
      const northWest = sampleIndex(westX, northY, width)
      const southEast = sampleIndex(eastX, southY, width)
      const alphaResponse = ((source[southEast + ALPHA] ?? 0) - (source[northWest + ALPHA] ?? 0)) / BYTE_MAX
      const detailResponse = (luminance(source, northWest) - luminance(source, southEast)) / BYTE_MAX
      const response = alphaResponse * SCENERY_ALPHA_LIGHT_WEIGHT + detailResponse * SCENERY_DETAIL_LIGHT_WEIGHT
      const brightness = 1 + response * SCENERY_BRIGHTNESS_RESPONSE
      const color = response * SCENERY_COLOR_SEPARATION
      data[index] = (data[index] ?? 0) * (brightness + color)
      data[index + 1] = (data[index + 1] ?? 0) * brightness
      data[index + BLUE] = (data[index + BLUE] ?? 0) * (brightness - color)
    }
  }
}

function daylightAtlas(atlas: SceneryAtlasSource): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  const width = 'naturalWidth' in atlas.source ? atlas.source.naturalWidth : atlas.source.width
  const height = 'naturalHeight' in atlas.source ? atlas.source.naturalHeight : atlas.source.height
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error(`Could not bake scenery daylight atlas ${atlas.id}`)
  context.drawImage(atlas.source, 0, 0)
  const pixels = context.getImageData(0, 0, width, height)
  shadeSceneryPixels(pixels.data, width, height, SCENERY_SPRITE_SIZE)
  context.putImageData(pixels, 0, 0)
  return canvas
}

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
  const baked = material === 'none' ? (night ? atlas.source : daylightAtlas(atlas)) : weatheredAtlas(atlas, material, night)
  return registerAtlasFrames(scene, { ...atlas, source: baked }, key, SCENERY_SPRITE_SIZE, material === 'snow' ? SNOW_SLOTS : 1)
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
