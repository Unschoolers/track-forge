import { GROUND_TILE_SIZE, type GroundTile } from './groundTexture'

/** Four authored snow patterns form one continuous 2×2 world repeat. */
export const SNOW_REPEAT_WORLD_SIZE = GROUND_TILE_SIZE * 2

/** Match the repeat rendered at ground level, including negative coordinates.
 * Terrain bakes can render at any resolution through their world transform. */
export function paintSnowGroundTile(context: CanvasRenderingContext2D, image: HTMLCanvasElement, tile: Pick<GroundTile, 'x' | 'y'>): void {
  const sourceSize = image.width / 2
  context.drawImage(image, (tile.x & 1) * sourceSize, (tile.y & 1) * sourceSize, sourceSize, sourceSize,
    tile.x * GROUND_TILE_SIZE, tile.y * GROUND_TILE_SIZE, GROUND_TILE_SIZE, GROUND_TILE_SIZE)
}
