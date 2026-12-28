import { PAINT_TILE_SIZE, type TextureChunk, type TexturePaint } from '@/domain/track/texturePaint'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { groundFrame } from './daylightArt'
import { groundTileVariant, groundViewportBounds, type GroundViewport } from './groundTexture'
import { paintTileResolution, paintTextureChunk, paintSurface } from './texturePaint'
import { paintWetGround } from './wetGroundArt'


export interface GroundPaintTile {
  readonly chunk: TextureChunk
  readonly paint: TexturePaint
  readonly night: boolean
  readonly wet?: boolean
  readonly environment?: TrackEnvironmentId
}

export function createGroundPaintTile(tile: GroundPaintTile): CanvasRenderingContext2D {
  const context = paintSurface(paintTileResolution(tile.paint.length))
  repaintGroundPaintTile(context, tile)
  return context
}

export function repaintGroundPaintTile(context: CanvasRenderingContext2D, { chunk, paint, night, wet, environment = 'grass' }: GroundPaintTile): void {
  const size = context.canvas.width
  context.clearRect(0, 0, size, size)
  paintTextureChunk(context, chunk, size, night, { paint, environment })
  if (!wet) return
  const variant = groundFrame({ ...chunk, variant: groundTileVariant(chunk.x, chunk.y) }, night)
  const scale = size / PAINT_TILE_SIZE
  context.save()
  context.scale(scale, scale)
  context.globalCompositeOperation = 'source-atop'
  paintWetGround(context, { environment, variant, night, left: 0, top: 0 })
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

export function createCanvasGroundPaint(paint: TexturePaint | undefined, night: boolean, environment: TrackEnvironmentId = 'grass') {
  if (!paint?.length) return undefined
  const size = paintTileResolution(paint.length, true)
  const tiles = paint.map(chunk => {
    const context = paintSurface(size)
    repaintGroundPaintTile(context, { chunk, paint, night, environment })
    return { image: context.canvas, left: chunk.x * PAINT_TILE_SIZE, top: chunk.y * PAINT_TILE_SIZE }
  })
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
