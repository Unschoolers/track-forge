// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type Phaser from 'phaser'
import { TopperSpriteRenderer, preloadTopperAtlas } from '@/phaser/rendering/topperSpriteRenderer'
import { topperAtlasFrame } from '@/presentation/topperAtlas'

function fixture(available = true) {
  function createImage(frame: number) {
    const sprite = {
      frame: { name: String(frame) },
      setFrame: vi.fn((next: number) => { sprite.frame.name = String(next) }),
      setDepth: vi.fn(),
      setPosition: vi.fn(),
      setRotation: vi.fn(),
      setDisplaySize: vi.fn(),
      setVisible: vi.fn(),
      destroy: vi.fn(),
      depth: 0,
    }
    for (const method of [sprite.setDepth, sprite.setPosition, sprite.setRotation, sprite.setDisplaySize, sprite.setVisible]) {
      method.mockReturnValue(sprite)
    }
    return sprite
  }
  const images: ReturnType<typeof createImage>[] = []
  function image(_x: number, _y: number, _key: string, frame: number) {
    const sprite = createImage(frame)
    images.push(sprite)
    return sprite
  }
  const spritesheet = vi.fn()
  const scene = { textures: { exists: () => available }, add: { image }, load: { spritesheet } } as unknown as Phaser.Scene
  const graphics = { depth: 5, fillStyle: vi.fn(), fillTriangle: vi.fn() } as unknown as Phaser.GameObjects.Graphics
  return { scene, graphics, images, spritesheet }
}

describe('topper sprites', () => {
  it('loads the shared sheet only when missing', () => {
    const missing = fixture(false)
    preloadTopperAtlas(missing.scene)
    expect(missing.spritesheet).toHaveBeenCalledOnce()
    const loaded = fixture()
    preloadTopperAtlas(loaded.scene)
    expect(loaded.spritesheet).not.toHaveBeenCalled()
  })

  it('reuses, hides and destroys upright sprites across frames and bridge depths', () => {
    const { scene, graphics, images } = fixture()
    const renderer = new TopperSpriteRenderer(scene)
    const identity = { icon: 'crown', color: 'pink' } as const
    renderer.beginFrame()
    renderer.draw(graphics, { x: 20, y: 30 }, 1, Math.PI / 2, identity)
    renderer.draw(graphics, { x: 40, y: 50 }, 1, 0, identity)
    renderer.endFrame()
    expect(images).toHaveLength(2)
    expect(images[0]?.setRotation).toHaveBeenCalledWith(-Math.PI / 2)
    expect(images[0]?.setPosition).toHaveBeenCalledWith(-12, expect.closeTo(30))
    expect(images[0]?.setDepth).toHaveBeenCalledWith(5.1)
    renderer.beginFrame()
    renderer.draw(graphics, { x: 20, y: 30 }, 1, 0, { icon: 'bolt', color: 'cyan' })
    renderer.endFrame()
    expect(images).toHaveLength(2)
    expect(images[0]?.setFrame).toHaveBeenCalledWith(topperAtlasFrame({ icon: 'bolt', color: 'cyan' }))
    expect(images[1]?.setVisible).toHaveBeenLastCalledWith(false)
    renderer.destroy()
    expect(images[0]?.destroy).toHaveBeenCalledOnce()
    expect(images[1]?.destroy).toHaveBeenCalledOnce()
  })

  it('keeps emblems readable in logical pixels across zoom levels', () => {
    const { scene, graphics, images } = fixture()
    const renderer = new TopperSpriteRenderer(scene)
    const identity = { icon: 'star', color: 'cyan' } as const
    renderer.beginFrame(0.5)
    renderer.draw(graphics, { x: 0, y: 0 }, 1, 0, identity)
    expect(images[0]?.setDisplaySize).toHaveBeenLastCalledWith(68, 68)
    renderer.beginFrame(2)
    renderer.draw(graphics, { x: 0, y: 0 }, 1, 0, identity)
    expect(images[0]?.setDisplaySize).toHaveBeenLastCalledWith(20, 20)
    renderer.beginFrame(Number.NaN)
    renderer.draw(graphics, { x: 0, y: 0 }, 1, 0, identity)
    expect(images[0]?.setDisplaySize).toHaveBeenLastCalledWith(34, 34)
  })

  it('draws a marker when the atlas is unavailable', () => {
    const { scene, graphics, images } = fixture(false)
    const renderer = new TopperSpriteRenderer(scene)
    renderer.draw(graphics, { x: 0, y: 0 }, 1, 0, { icon: 'star', color: 'cyan' })
    expect(images).toHaveLength(0)
    expect(graphics.fillTriangle).toHaveBeenCalled()
  })
})
