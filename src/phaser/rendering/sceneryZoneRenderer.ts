import type Phaser from 'phaser'
import type { GroundViewport, WorldBounds } from '@/presentation/environments/groundTexture'
import { createArtCanvas } from '@/presentation/environments/meadowBitmapArt'
import { drawZoneArt } from '@/presentation/environments/zoneArt'
import { ZONE_ANIMATION_FRAMES } from '@/presentation/environments/zoneMotion'
import type { ZoneItem } from '@/presentation/environments/zonePlacement'
import { zoneSpriteRotation } from '@/presentation/environments/zoneStamps'
import { terrainChunkVisible } from './raceTerrainChunks'
import { raceBoundsVisibility } from './raceTileVisibility'
import { WORLD_RENDER_DEPTH } from './renderLayers'
import {
  bakeZoneChunk, chooseZoneChunkDivisor, planZoneChunks,
  type ZoneChunk, ZONE_CHUNK_GUTTER, zoneChunkTextureBounds, zoneStampBounds,
} from './sceneryZoneRendererChunks'

const ANIMATION_FRAME_MS = 180
const ANIMATION_SIZE = 160
const ANIMATION_ART_SPAN = 108
const NORMALIZED_ART_SIZE = 100
const ANIMATION_ART_SCALE = ANIMATION_SIZE / ANIMATION_ART_SPAN
const ANIMATION_SPRITE_SCALE = ANIMATION_ART_SPAN / NORMALIZED_ART_SIZE
const ANIMATION_PADDING = 2
const ANIMATION_STRIDE = ANIMATION_SIZE + ANIMATION_PADDING
const ATLAS_COLUMNS = 6
const CHUNK_FRAME = 'zone'
const HALF = 0.5
let nextRenderer = 0

type ZoneCamera = Pick<Phaser.Cameras.Scene2D.Camera, 'scrollX' | 'scrollY' | 'width' | 'height' | 'zoom'>

interface ZoneSprite {
  readonly visible: boolean
  setDisplaySize(width: number, height: number): ZoneSprite
  setRotation(rotation: number): ZoneSprite
  setDepth(depth: number): ZoneSprite
  setVisible(visible: boolean): unknown
  setFrame(frame: string, updateSize: boolean, updateOrigin: boolean): unknown
  destroy(): void
}

interface ZoneTexture {
  add(...args: Parameters<Phaser.Textures.Texture['add']>): unknown
}

interface ZoneScene {
  readonly cameras: { readonly main: ZoneCamera }
  readonly add: { image(x: number, y: number, key: string, frame: string): ZoneSprite }
  readonly textures: { create(key: string, canvas: HTMLCanvasElement): ZoneTexture | null; remove(key: string): unknown }
}

interface ChunkImage {
  readonly key: string
  readonly signature: string
  readonly bounds: WorldBounds
  readonly image: ZoneSprite
}

interface AnimatedImage {
  readonly bounds: WorldBounds
  readonly image: ZoneSprite
  readonly item: ZoneItem
  frame: number
}

function crowdFrameKey(variant: number, frame: number): string {
  return `crowd:${variant}:${frame}`
}

function frameAt(phase: number, tick: number): number {
  return (Math.floor(phase * ZONE_ANIMATION_FRAMES) + tick) % ZONE_ANIMATION_FRAMES
}

function zoneAnimationAtlas(scene: ZoneScene, key: string, items: readonly ZoneItem[], night: boolean): void {
  const variants = new Set(items.map(item => item.variant))
  const frameTotal = variants.size * ZONE_ANIMATION_FRAMES
  const { canvas, context } = createArtCanvas(Math.min(frameTotal, ATLAS_COLUMNS) * ANIMATION_STRIDE, Math.ceil(frameTotal / ATLAS_COLUMNS) * ANIMATION_STRIDE)
  const frames = []
  let index = 0
  for (const variant of variants) {
    for (let frame = 0; frame < ZONE_ANIMATION_FRAMES; frame += 1) {
      const x = index % ATLAS_COLUMNS * ANIMATION_STRIDE
      const y = Math.floor(index / ATLAS_COLUMNS) * ANIMATION_STRIDE
      context.setTransform(ANIMATION_ART_SCALE, 0, 0, ANIMATION_ART_SCALE, x + ANIMATION_SIZE * HALF, y + ANIMATION_SIZE * HALF)
      drawZoneArt(context, 'crowd', variant, frame, night)
      frames.push({ key: crowdFrameKey(variant, frame), x, y })
      index += 1
    }
  }
  const texture = scene.textures.create(key, canvas)
  if (!texture) throw new Error('Could not register scenery zone animation atlas')
  for (const frame of frames) {
    if (texture.add(frame.key, 0, frame.x, frame.y, ANIMATION_SIZE, ANIMATION_SIZE)) continue
    scene.textures.remove(key)
    throw new Error(`Could not register scenery zone frame ${frame.key}`)
  }
}

function chunkSignature(chunk: ZoneChunk, divisor: number, night: boolean): string {
  return `${night}:${divisor}:${JSON.stringify(chunk.items)}`
}

function cameraViewport(camera: ZoneCamera): GroundViewport {
  const { scrollX, scrollY, width, height, zoom } = camera
  const rotation = 'rotation' in camera && typeof camera.rotation === 'number' ? camera.rotation : 0
  return { centerX: scrollX + width * HALF, centerY: scrollY + height * HALF, width, height, zoom, rotation }
}

function setZoneVisibility(window: WorldBounds, object: Pick<ChunkImage, 'image' | 'bounds'>): void {
  const { image, bounds } = object
  const visible = terrainChunkVisible(bounds, window)
  if (visible !== image.visible) image.setVisible(visible)
}

export class SceneryZoneRenderer {
  private readonly prefix = `scenery-zone-${++nextRenderer}`
  private readonly chunks = new Map<string, ChunkImage>()
  private readonly animations: AnimatedImage[] = []
  private animationTexture: string | undefined
  private source: readonly ZoneItem[] | undefined
  private night = false
  private animate = false
  private tick = -1
  private visibleWindow: WorldBounds | undefined

  constructor(private readonly scene: ZoneScene) {}

  render(items: readonly ZoneItem[], night: boolean, animate: boolean): void {
    if (this.source === items && this.night === night && this.animate === animate) return
    this.source = undefined
    const window = this.visibleWindow
    this.visibleWindow = undefined
    const moving = animate ? items.filter(item => item.feature === 'crowd') : []
    const statics = moving.length ? items.filter(item => item.feature !== 'crowd') : items
    this.renderChunks(statics, night)
    this.clearAnimations()
    if (moving.length) this.renderAnimations(moving, night)
    if (window) this.updateWindow(window)
    this.source = items
    this.night = night
    this.animate = animate
  }

  update(elapsedMs: number): void {
    if (this.animations.length === 0 || !Number.isFinite(elapsedMs)) return
    const tick = Math.floor(Math.max(0, elapsedMs) / ANIMATION_FRAME_MS)
    if (tick === this.tick) return
    this.tick = tick
    const visible = raceBoundsVisibility(cameraViewport(this.scene.cameras.main))
    for (const sprite of this.animations) {
      if (!sprite.image.visible || !visible(sprite.bounds)) continue
      const frame = frameAt(sprite.item.phase, tick)
      if (sprite.frame === frame) continue
      sprite.image.setFrame(crowdFrameKey(sprite.item.variant, frame), false, false)
      sprite.frame = frame
    }
  }

  destroy(): void {
    for (const [id, chunk] of this.chunks) this.removeChunk(id, chunk)
    this.clearAnimations()
    this.source = undefined
    this.visibleWindow = undefined
  }

  /** Share the race's padded, rotation-aware terrain window. */
  updateWindow(window: WorldBounds): void {
    const previous = this.visibleWindow
    if (previous && previous.left === window.left && previous.right === window.right &&
      previous.top === window.top && previous.bottom === window.bottom) return
    this.visibleWindow = window
    for (const chunk of this.chunks.values()) setZoneVisibility(window, chunk)
    for (const sprite of this.animations) setZoneVisibility(window, sprite)
  }

  private renderChunks(items: readonly ZoneItem[], night: boolean): void {
    const plan = planZoneChunks(items)
    const divisor = chooseZoneChunkDivisor(plan)
    const signatures = new Map([...plan].map(([id, chunk]) => [id, chunkSignature(chunk, divisor, night)]))
    for (const [id, chunk] of this.chunks) {
      if (chunk.signature !== signatures.get(id)) this.removeChunk(id, chunk)
    }
    for (const [id, chunk] of plan) {
      const signature = signatures.get(id)
      if (signature !== undefined && !this.chunks.has(id)) this.renderChunk(id, signature, chunk, divisor, night)
    }
  }

  private renderChunk(id: string, signature: string, chunk: ZoneChunk, divisor: number, night: boolean): void {
    const bounds = zoneChunkTextureBounds(chunk.bounds, divisor)
    const canvas = bakeZoneChunk(chunk, bounds, divisor, night)
    const key = `${this.prefix}:${id}`
    const texture = this.scene.textures.create(key, canvas)
    if (!texture) throw new Error(`Could not register scenery zone tile ${id}`)
    const w = bounds.right - bounds.left
    const h = bounds.bottom - bounds.top
    let image: ZoneSprite | undefined
    try {
      if (!texture.add(CHUNK_FRAME, 0, ZONE_CHUNK_GUTTER, ZONE_CHUNK_GUTTER, Math.round(w / divisor), Math.round(h / divisor))) {
        throw new Error(`Could not register scenery zone tile frame ${id}`)
      }
      image = this.scene.add.image(bounds.left + w * HALF, bounds.top + h * HALF, key, CHUNK_FRAME)
      image.setDisplaySize(w, h).setDepth(WORLD_RENDER_DEPTH.environmentScenery)
      this.chunks.set(id, { key, signature, image, bounds })
    } catch (error) {
      image?.destroy()
      this.scene.textures.remove(key)
      throw error
    }
  }

  private removeChunk(id: string, chunk: ChunkImage): void {
    chunk.image.destroy()
    this.scene.textures.remove(chunk.key)
    this.chunks.delete(id)
  }

  private renderAnimations(items: readonly ZoneItem[], night: boolean): void {
    const key = `${this.prefix}:motion`
    zoneAnimationAtlas(this.scene, key, items, night)
    this.animationTexture = key
    for (const item of items) {
      const size = item.size * ANIMATION_SPRITE_SCALE
      const frame = frameAt(item.phase, 0)
      const image = this.scene.add.image(item.x, item.y, key, crowdFrameKey(item.variant, frame))
        .setDisplaySize(size, size).setRotation(zoneSpriteRotation(item)).setDepth(WORLD_RENDER_DEPTH.environmentScenery)
      this.animations.push({ bounds: zoneStampBounds(item), image, item, frame })
    }
  }

  private clearAnimations(): void {
    for (const sprite of this.animations) sprite.image.destroy()
    this.animations.length = 0
    if (this.animationTexture) this.scene.textures.remove(this.animationTexture)
    this.animationTexture = undefined
    this.tick = -1
  }
}
