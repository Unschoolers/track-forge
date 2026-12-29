import type Phaser from 'phaser'
import { createArtCanvas } from '@/presentation/environments/meadowBitmapArt'
import { SCENERY_SPRITE_SIZE, type SceneryAtlasSource } from '@/presentation/environments/sceneryBitmapArt'
import { registerAtlasFrames } from './sceneryAtlasTexture'

export const SHADOW_FRAME_SIZE = 40
const FEATHER = .58
const SHADOW_COLOR = '#101534'

/** Filter the alpha silhouettes once, isolating each cell from its neighbours.
 * The same mask serves every scale, orientation and weather variant. */
export function registerShadowAtlas(scene: Phaser.Scene, atlas: SceneryAtlasSource): string {
  const key = `trackforge-shadow-${atlas.id}`
  if (scene.textures.exists(key)) return key
  const size = SHADOW_FRAME_SIZE
  const { canvas, context } = createArtCanvas(atlas.columns * size, Math.ceil(atlas.kinds.length / atlas.columns) * size)
  const source = SCENERY_SPRITE_SIZE
  for (const index of atlas.kinds.keys()) {
    const col = index % atlas.columns
    const row = Math.floor(index / atlas.columns)
    context.save()
    context.beginPath()
    context.rect(col * size, row * size, size, size)
    context.clip()
    context.filter = `blur(${FEATHER}px)`
    context.drawImage(atlas.source, col * source, row * source, source, source, col * size, row * size, size, size)
    context.restore()
  }
  context.globalCompositeOperation = 'source-in'
  context.fillStyle = SHADOW_COLOR
  context.fillRect(0, 0, canvas.width, canvas.height)
  return registerAtlasFrames(scene, { ...atlas, source: canvas }, key, size)
}
