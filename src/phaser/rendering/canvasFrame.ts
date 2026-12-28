import type Phaser from 'phaser'

/** A canvas that never serves pixel queries can skip CanvasTexture's retained
 * RGBA copy. The owner must update the source after edits and remove the key. */
export function registerCanvasFrame(textures: Pick<Phaser.Textures.TextureManager, 'create' | 'remove'>,
  key: string, canvas: HTMLCanvasElement) {
  const texture = textures.create(key, canvas)
  if (!texture) throw new Error(`Cannot register texture ${key}`)
  try {
    const frame = texture.add('__BASE', 0, 0, 0, canvas.width, canvas.height)
    if (!frame) throw new Error(`Cannot register frame ${key}`)
    return { texture, source: frame.source }
  } catch (error) {
    textures.remove(key)
    throw error
  }
}
