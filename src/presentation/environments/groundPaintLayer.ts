import { PAINT_TILE_SIZE, type TextureChunk, type TexturePaint } from '@/domain/track/texturePaint'
import { groundFrame } from './daylightArt'
import { groundTileVariant, groundViewportBounds, type GroundViewport } from './groundTexture'
import { PAINT_TILE_RESOLUTION, paintTextureChunk } from './texturePaint'
import { paintWetGround } from './wetGroundArt'


export interface GroundPaintTile {
  readonly chunk: TextureChunk
  readonly paint: TexturePaint
  readonly night: boolean
  readonly wet?: boolean
}

export function createGroundPaintTile(tile: GroundPaintTile): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = PAINT_TILE_RESOLUTION
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Cannot create painted ground tile')
  repaintGroundPaintTile(context, tile)
  return context
}

export function repaintGroundPaintTile(context: CanvasRenderingContext2D, { chunk, paint, night, wet }: GroundPaintTile): void {
  context.clearRect(0, 0, PAINT_TILE_RESOLUTION, PAINT_TILE_RESOLUTION)
  paintTextureChunk(context, chunk, PAINT_TILE_RESOLUTION, night, paint)
  if (!wet) return
  const variant = groundFrame({ ...chunk, variant: groundTileVariant(chunk.x, chunk.y) }, night)
  const scale = PAINT_TILE_RESOLUTION / PAINT_TILE_SIZE
  context.save()
  context.scale(scale, scale)
  context.globalCompositeOperation = 'source-atop'
  paintWetGround(context, { environment: 'grass', variant, night, left: 0, top: 0 })
  context.restore()
}

/** Reuse the culling window for the life of the layer. */
export class GroundPaintVisibility {
  private readonly bounds = { left: 0, top: 0, right: 0, bottom: 0 }

  update(view: GroundViewport): void {
    groundViewportBounds(view, this.bounds)
  }

  includes(left: number, top: number): boolean {
    const bounds = this.bounds
    return left < bounds.right && top < bounds.bottom && left + PAINT_TILE_SIZE > bounds.left && top + PAINT_TILE_SIZE > bounds.top
  }
}

export function createCanvasGroundPaint(paint: TexturePaint | undefined, night: boolean) {
  if (!paint?.length) return undefined
  const tiles = paint.map(chunk => ({
    image: createGroundPaintTile({ chunk, paint, night }).canvas,
    left: chunk.x * PAINT_TILE_SIZE,
    top: chunk.y * PAINT_TILE_SIZE,
  }))
  const visibility = new GroundPaintVisibility()
  return (context: CanvasRenderingContext2D, view: GroundViewport): void => {
    visibility.update(view)
    for (let i = 0; i < tiles.length; i++) {
      const tile = tiles[i]
      if (tile && visibility.includes(tile.left, tile.top)) {
        context.drawImage(tile.image, tile.left, tile.top, PAINT_TILE_SIZE, PAINT_TILE_SIZE)
      }
    }
  }
}
