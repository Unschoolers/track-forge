import { createEffectGraphics } from '../fixtures/visualGraphics'
import { describe, expect, it, vi } from 'vitest'
import type Phaser from 'phaser'
import { createRaceLampPostBatch, prepareRaceLampBody, renderLampPosts, type LampPost } from '@/phaser/rendering/lampPostRenderer'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'

const post = (x: number, y: number): LampPost => ({
  position: { x, y }, roadAnchor: { x: x - 30, y }, side: 1,
  height: 18, baseHeight: 0, terrainHeight: 0,
  shadowEnd: { x: x + 30, y: y + 10 }, bridge: false, pathDistance: x, spacing: 150,
})

function graphicsRecorder() {
  return {
    ...createEffectGraphics(), scaleCanvas: vi.fn(), generateTexture: vi.fn(), destroy: vi.fn(),
  }
}

function createScene() {
  const graphics = graphicsRecorder()
  const images: ReturnType<typeof createImage>[] = []
  const remove = vi.fn()
  const once = vi.fn()
  const add = vi.fn((x: number, y: number, key: string) => {
    const image = createImage(x, y, key)
    images.push(image)
    return image
  })
  return {
    graphics, images, remove, once, add,
    scene: {
      add: { image: add, graphics: vi.fn(() => graphics) },
      textures: { exists: vi.fn(() => true), get: vi.fn(() => ({ source: [] })), remove }, events: { once },
    } as unknown as Phaser.Scene,
  }
}

function createImage(x: number, y: number, key: string) {
  const image = {
    x, y, key, visible: true, setDepth: vi.fn().mockReturnThis(),
    setDisplaySize: vi.fn().mockReturnThis(), setRotation: vi.fn().mockReturnThis(),
    setTint: vi.fn().mockReturnThis(), setAlpha: vi.fn().mockReturnThis(),
    setVisible: vi.fn((value: boolean) => { image.visible = value; return image }),
  }
  return image
}

describe('race lamp bodies', () => {
  it.each([false, true])('bakes the shared body at 16x and retires its texture on shutdown (lit=%s)', night => {
    const { scene, graphics, once, remove } = createScene()
    const tint = 0xffc783
    const key = prepareRaceLampBody(scene, night, tint)
    const vector = graphicsRecorder()
    const source = post(8, 8)
    renderLampPosts(vector as unknown as Phaser.GameObjects.Graphics, [source], night, tint)
    expect(graphics.scaleCanvas).toHaveBeenCalledWith(16, 16)
    expect(graphics.fillStyle.mock.calls).toEqual(vector.fillStyle.mock.calls)
    expect(graphics.fillCircle.mock.calls).toEqual(vector.fillCircle.mock.calls)
    expect(graphics.lineStyle.mock.calls).toEqual(vector.lineStyle.mock.calls.slice(night ? 0 : 1))
    expect(graphics.lineBetween.mock.calls).toEqual(vector.lineBetween.mock.calls.slice(night ? 0 : 1))
    expect(graphics.generateTexture).toHaveBeenCalledWith(key, 256, 256)
    expect(graphics.destroy).toHaveBeenCalledOnce()
    expect(once).toHaveBeenCalledWith('shutdown', expect.any(Function))
    once.mock.calls[0]?.[1]()
    expect(remove).toHaveBeenCalledWith(key)
  })

  it('reuses the body texture and preserves each shadow/body order, dimensions, world geometry and visibility', () => {
    const { scene, images, add } = createScene()
    const batch = createRaceLampPostBatch(scene, [post(20, 40), post(120, 140)], false, 'body')
    expect(add.mock.calls).toEqual([[35, 45, '__WHITE'], [20, 40, 'body'], [135, 145, '__WHITE'], [120, 140, 'body']])
    const [shadow, body] = images
    expect(shadow?.setDisplaySize).toHaveBeenCalledWith(Math.hypot(30, 10), 3.2)
    expect(shadow?.setRotation).toHaveBeenCalledWith(Math.atan2(10, 30))
    expect(shadow?.setTint).toHaveBeenCalledWith(0x17201c)
    expect(shadow?.setAlpha).toHaveBeenCalledWith(.24)
    expect(body?.setDisplaySize).toHaveBeenCalledWith(16, 16)
    for (const image of images) expect(image.setDepth).toHaveBeenCalledWith(WORLD_RENDER_DEPTH.lamp)
    batch.setVisible(false)
    expect(batch.visible).toBe(false)
    expect(images.every(image => !image.visible)).toBe(true)
    batch.setVisible(true)
    expect(batch.visible).toBe(true)
    expect(images.every(image => image.visible)).toBe(true)
  })

  it('creates only the lit bodies, and skips a zero-length shadow', () => {
    const { scene, add } = createScene()
    const source = post(20, 40)
    createRaceLampPostBatch(scene, [source], true, 'lit')
    createRaceLampPostBatch(scene, [{ ...source, shadowEnd: source.position }], false, 'day')
    expect(add.mock.calls).toEqual([[20, 40, 'lit'], [20, 40, 'day']])
  })
})
