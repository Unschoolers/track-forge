import type Phaser from 'phaser'
import { PAINT_TILE_SIZE, type TexturePaint } from '@/domain/track/texturePaint'
import { createGroundPaintTile, GroundPaintVisibility, repaintGroundPaintTile, type GroundPaintTile } from '@/presentation/environments/groundPaintLayer'
import type { GroundViewport } from '@/presentation/environments/groundTexture'
import { textureChunkCacheKey } from '@/presentation/environments/texturePaintMasks'
import { paintTileResolution } from '@/presentation/environments/texturePaint'
import { WORLD_RENDER_DEPTH } from './renderLayers'

interface PaintSprite {
  readonly image: Phaser.GameObjects.Image
  readonly key: string
  readonly context: CanvasRenderingContext2D
  readonly source: Phaser.Textures.TextureSource
  cacheKey: ReturnType<typeof textureChunkCacheKey>
}

let nextTexture = 0

/** Track-local textures above the base Meadow art and below authored features. */
export class GroundPaintRenderer {
  private readonly sprites = new Map<string, PaintSprite>()
  private visibleCandidates: PaintSprite[] = []
  private readonly visibility = new GroundPaintVisibility()
  private source: TexturePaint | undefined
  private night = false
  private resolution = 0

  constructor(private readonly scene: Phaser.Scene, private readonly wet: boolean) {}

  render(view: GroundViewport, paint: TexturePaint, night: boolean): void {
    if (this.source !== paint || this.night !== night) this.synchronize(paint, night)
    this.visibility.update(view)
    for (let i = 0; i < this.visibleCandidates.length; i++) {
      const sprite = this.visibleCandidates[i]
      if (!sprite) continue
      const { image } = sprite
      const visible = this.visibility.includes(image.x, image.y)
      if (visible !== image.visible) image.setVisible(visible)
    }
  }

  destroy(): void {
    for (const sprite of this.sprites.values()) this.destroySprite(sprite)
    this.sprites.clear()
    this.visibleCandidates = []
    this.source = undefined
  }

  private synchronize(paint: TexturePaint, night: boolean): void {
    const resolution = paintTileResolution(paint.length)
    if (this.resolution !== resolution) this.destroy()
    this.resolution = resolution
    const keys = new Set<string>()
    for (const chunk of paint) {
      const position = `${chunk.x}:${chunk.y}`
      keys.add(position)
      const tile = { chunk, paint, night, wet: this.wet }
      const cacheKey = textureChunkCacheKey(chunk, paint)
      const current = this.sprites.get(position)
      if (!current) this.sprites.set(position, this.createSprite(tile, cacheKey))
      else if (this.night !== night || current.cacheKey !== cacheKey) {
        repaintGroundPaintTile(current.context, tile)
        current.source.update()
        current.cacheKey = cacheKey
      }
    }
    for (const [position, sprite] of this.sprites) {
      if (keys.has(position)) continue
      this.destroySprite(sprite)
      this.sprites.delete(position)
    }
    this.visibleCandidates = Array.from(this.sprites.values())
    this.source = paint
    this.night = night
  }

  private createSprite(tile: GroundPaintTile, cacheKey: PaintSprite['cacheKey']): PaintSprite {
    const key = `trackforge-painted-ground-${nextTexture++}`
    // The editor only writes to the canvas. A CanvasTexture would read back
    // and retain a second copy of every RGBA pixel for unused pixel queries.
    const context = createGroundPaintTile(tile)
    const { canvas } = context
    const texture = this.scene.textures.create(key, canvas)
    if (!texture) throw new Error('Cannot register painted ground tile')
    try {
      const frame = texture.add('__BASE', 0, 0, 0, canvas.width, canvas.height)
      if (!frame) throw new Error('Cannot register painted ground frame')
      const image = this.scene.add.image(tile.chunk.x * PAINT_TILE_SIZE, tile.chunk.y * PAINT_TILE_SIZE, key)
        .setOrigin(0).setDepth(WORLD_RENDER_DEPTH.ground + 1).setDisplaySize(PAINT_TILE_SIZE, PAINT_TILE_SIZE)
      return { image, key, source: frame.source, context, cacheKey }
    } catch (error) {
      this.scene.textures.remove(key)
      throw error
    }
  }

  private destroySprite({ image, key }: PaintSprite): void {
    image.destroy()
    this.scene.textures.remove(key)
  }
}
