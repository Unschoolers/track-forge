// @vitest-environment node
import { createEffectGraphics } from '../fixtures/visualGraphics'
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
  const graphics = { depth: 5, ...createEffectGraphics() } as unknown as Phaser.GameObjects.Graphics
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
    renderer.draw(graphics, { x: 20, y: 30, angle: 0 }, { x: 1, y: 1 }, Math.PI / 2, identity)
    renderer.draw(graphics, { x: 40, y: 50, angle: 0 }, { x: 1, y: 1 }, 0, identity)
    renderer.endFrame()
    expect(images).toHaveLength(2)
    expect(images[0]?.setRotation).toHaveBeenCalledWith(-Math.PI / 2)
    expect(images[0]?.setPosition).toHaveBeenCalledWith(17, 11)
    expect(images[0]?.setDepth).toHaveBeenCalledWith(5.1)
    renderer.beginFrame()
    renderer.draw(graphics, { x: 20, y: 30, angle: 0 }, { x: 1, y: 1 }, 0, { icon: 'bolt', color: 'cyan' })
    renderer.endFrame()
    expect(images).toHaveLength(2)
    expect(images[0]?.setFrame).toHaveBeenCalledWith(topperAtlasFrame({ icon: 'bolt', color: 'cyan' }))
    expect(images[1]?.setVisible).toHaveBeenLastCalledWith(false)
    renderer.destroy()
    expect(images[0]?.destroy).toHaveBeenCalledOnce()
    expect(images[1]?.destroy).toHaveBeenCalledOnce()
  })

  it.each([
    [0, -3, -1, -3, -19],
    [Math.PI / 2, 1, -3, 19, -3],
    [Math.PI, 3, 1, 3, 19],
    [-Math.PI / 2, -1, 3, -19, 3],
  ])('keeps the mount fixed on the roof at heading %f', (angle, x, y, tipX, tipY) => {
    const { scene, graphics, images } = fixture()
    const renderer = new TopperSpriteRenderer(scene)
    for (const camera of [0, 1.1]) {
      renderer.beginFrame()
      renderer.draw(graphics, { x: 0, y: 0, angle }, { x: 1, y: 1 }, camera, { icon: 'flag', color: 'cyan' })
      expect(graphics.lineBetween).toHaveBeenLastCalledWith(expect.closeTo(x), expect.closeTo(y),
        expect.closeTo(tipX), expect.closeTo(tipY))
      expect(images[0]?.setPosition).toHaveBeenLastCalledWith(expect.closeTo(tipX), expect.closeTo(tipY))
      expect(images[0]?.setDisplaySize).toHaveBeenLastCalledWith(17, 17)
    }
  })

  it('follows pitch and suspension scale without stretching the ornament', () => {
    const { scene, graphics, images } = fixture()
    const renderer = new TopperSpriteRenderer(scene)
    renderer.draw(graphics, { x: 10, y: 20, angle: 0 }, { x: 0.8, y: 1.25 }, 0, { icon: 'star', color: 'lime' })
    expect(graphics.lineBetween).toHaveBeenLastCalledWith(7.6, 18.75, 7.6, -3.75)
    expect(images[0]?.setDisplaySize).toHaveBeenLastCalledWith(21.25, 21.25)
  })

  it.each([false, true])('keeps the mount fixed through turns with reduced motion %s', reduced => {
    const { scene, graphics, images } = fixture()
    const renderer = new TopperSpriteRenderer(scene, reduced)
    const identity = { icon: 'turbo', color: 'lime' } as const
    const straight = { ...identity }
    for (let frame = 0; frame < 10; frame++) {
      renderer.beginFrame(1 / 60)
      renderer.draw(graphics, { x: 0, y: 0, angle: 0, yawRate: 2 }, { x: 1, y: 1 }, 0, identity)
      expect(graphics.lineBetween).toHaveBeenLastCalledWith(-3, -1, expect.any(Number), expect.any(Number))
      renderer.draw(graphics, { x: 0, y: 0, angle: 0 }, { x: 1, y: 1 }, 0, straight)
      renderer.endFrame()
    }
    expect(images[1]?.setPosition).toHaveBeenLastCalledWith(-3, -19)
    const [x, y] = images[0]?.setPosition.mock.calls.at(-1) ?? []
    expect(Math.hypot(x + 3, y + 1)).toBeCloseTo(18)
    if (reduced) expect(x).toBe(-3)
    else expect(x).toBeLessThan(-5)
  })

  it('keeps the selected emblem on its own car through a side-by-side pass', () => {
    const { scene, graphics, images } = fixture()
    const renderer = new TopperSpriteRenderer(scene)
    const identity = { icon: 'flag', color: 'cyan' } as const
    const car = { x: 0, y: 0, angle: 0, z: 0 }
    const other = { x: -3, y: -19, z: 0 }
    const draw = () => {
      renderer.draw(graphics, car, { x: 1, y: 1 }, 0, identity)
      renderer.endFrame()
      return images[0]
    }
    renderer.beginFrame(0, [car, other])
    expect(draw()?.setPosition).toHaveBeenLastCalledWith(-3, -1)
    expect(graphics.lineBetween).not.toHaveBeenCalled()
    renderer.beginFrame(0, [car], [{ pose: { ...other, x: 28 } }])
    expect(draw()?.setPosition).toHaveBeenLastCalledWith(-3, -10)
    renderer.beginFrame(0, [car, { ...other, z: 20 }, { ...other, finishedAt: 0 }])
    expect(draw()?.setPosition).toHaveBeenLastCalledWith(-3, -19)
    renderer.beginFrame(0, [car], [{ pose: other }])
    expect(draw()?.setPosition).toHaveBeenLastCalledWith(-3, -1)
    renderer.beginFrame(0, [car])
    expect(draw()?.setDisplaySize).toHaveBeenLastCalledWith(17, 17)
    expect(images).toHaveLength(1)
  })

  it('draws a marker when the atlas is unavailable', () => {
    const { scene, graphics, images } = fixture(false)
    const renderer = new TopperSpriteRenderer(scene)
    renderer.draw(graphics, { x: 0, y: 0, angle: 0 }, { x: 1, y: 1 }, 0, { icon: 'star', color: 'cyan' })
    expect(images).toHaveLength(0)
    expect(graphics.fillCircle).toHaveBeenLastCalledWith(-3, -19, expect.any(Number))
  })
})
