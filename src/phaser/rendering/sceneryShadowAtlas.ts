import type Phaser from 'phaser'
import type { SceneryPropKind } from '@/domain/track/trackEnvironment'
import { createArtCanvas } from '@/presentation/environments/meadowBitmapArt'
import { SCENERY_SPRITE_SIZE, type SceneryAtlasSource } from '@/presentation/environments/sceneryBitmapArt'
import type { SceneryBitmapSprite } from '@/presentation/environments/sceneryPresentation'
import { projectSunShadow } from './lighting'
import { registerAtlasFrames } from './sceneryAtlasTexture'

export const SHADOW_FRAME_SIZE = 96
const FEATHER = 1.4
const SHADOW_COLOR = '#101534'

// Apparent height relative to the authored sprite width, independent of collision.
const PROP_RELIEF = {
  'grass-shrub': .13, 'grass-wildflowers': .06, 'grass-boulder': .12, 'grass-log': .08,
  'city-trash-bin': .14, 'city-bus-stop': .15, 'city-house': .18, 'city-building': .24,
  'desert-cactus': .19, 'desert-rock-spire': .22, 'desert-rock-cluster': .1, 'desert-boulder': .13,
  'kids-blocks': .14, 'kids-teddy': .16, 'kids-crayons': .04, 'kids-book': .04,
  'kids-dinosaur': .15, 'kids-top': .11,
} satisfies Record<SceneryPropKind, number>

export function sceneryShadowCenter(prop: Pick<SceneryBitmapSprite, 'x' | 'y' | 'kind' | 'size'>) {
  return projectSunShadow(prop, prop.size * PROP_RELIEF[prop.kind])
}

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
  return registerAtlasFrames(scene, { ...atlas, source: canvas }, key, size, 1)
}
