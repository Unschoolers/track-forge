// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import type Phaser from 'phaser'
import type { LampPost } from '@/phaser/rendering/lampPostRenderer'
import { createNightLampSprites } from '@/phaser/rendering/nightRenderer'
import { terrainChunkVisible } from '@/phaser/rendering/raceTerrainChunks'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'

const post = (bridge: boolean, x: number): LampPost => ({
  position: { x: x + 30, y: 40 }, roadAnchor: { x, y: 40 },
  side: 1, height: 18, baseHeight: 0, terrainHeight: 0,
  shadowEnd: { x, y: 40 }, bridge, pathDistance: x, spacing: 150,
})

afterEach(() => vi.restoreAllMocks())

it('bakes shared additive artwork once, submits two sprites per lamp and culls both together', () => {
  const gradient = { addColorStop: vi.fn() }
  const context = { scale: vi.fn(), createRadialGradient: vi.fn(() => gradient), fillRect: vi.fn(), fillStyle: '' }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValue(context as unknown as CanvasRenderingContext2D)
  const texture = { add: vi.fn(() => true) }
  const registered = new Set<string>()
  const textures = { exists: (key: string) => registered.has(key), addCanvas: vi.fn((key: string, _canvas: HTMLCanvasElement) => {
    registered.add(key)
    return texture
  }), remove: vi.fn() }
  function sprite() {
    const image = {
      visible: true,
      setOrigin: vi.fn().mockReturnThis(), setDisplaySize: vi.fn().mockReturnThis(),
      setDepth: vi.fn().mockReturnThis(), setBlendMode: vi.fn().mockReturnThis(),
      setTint: vi.fn().mockReturnThis(), setAlpha: vi.fn().mockReturnThis(), setRotation: vi.fn().mockReturnThis(),
      setVisible: vi.fn((visible: boolean) => { image.visible = visible; return image }),
    }
    return image
  }
  const images: ReturnType<typeof sprite>[] = []
  const addImage = vi.fn((_x: number, _y: number, _key: string, _frame: string) => {
    const image = sprite()
    images.push(image)
    return image
  })
  const scene = { textures, add: { image: addImage } } as unknown as Phaser.Scene
  expect(createNightLampSprites(scene, [], 1)).toEqual([])
  expect(textures.addCanvas).not.toHaveBeenCalled()
  const batches = createNightLampSprites(scene, [post(false, 0), post(true, 150)], 1)
  expect(textures.addCanvas).toHaveBeenCalledTimes(1)
  expect(context.createRadialGradient).toHaveBeenCalledTimes(4)
  expect(gradient.addColorStop).toHaveBeenCalledWith(1, 'rgba(255, 255, 255, 0)')
  expect(context.fillRect).toHaveBeenCalledTimes(4)
  expect(texture.add).toHaveBeenCalledTimes(4)
  expect(addImage.mock.calls.map(call => call[3])).toEqual(['road', 'fixture', 'bridge-road', 'bridge-fixture'])
  expect(images.map(image => image.setDisplaySize.mock.calls[0])).toEqual([[96 * 1.7, 96 * 0.9], [36, 36], [112 * 1.7, 112 * 0.9], [36, 36]])
  expect(images[0]?.setRotation).toHaveBeenCalledWith(Math.PI)
  for (const image of images) {
    expect(image.setDepth).toHaveBeenCalledWith(WORLD_RENDER_DEPTH.nightLight - 0.01)
    expect(image.setBlendMode).toHaveBeenCalledWith(1)
  }
  const view = { left: 204, right: 205, top: 40, bottom: 41 }
  for (const batch of batches) batch.graphics.setVisible(terrainChunkVisible(batch.bounds, view))
  expect(images.map(image => image.visible)).toEqual([false, false, true, true])
  expect(batches.map(batch => batch.graphics.visible)).toEqual([false, true])
  for (const environment of ['desert', 'cityscape', 'kids-room'] as const) {
    createNightLampSprites(scene, [post(false, 0)], 1, environment)
  }
  expect(textures.addCanvas).toHaveBeenCalledTimes(1)
  expect(context.fillRect).toHaveBeenCalledTimes(4)
  const roadTints = images.filter((_, index) => index % 2 === 0).map(image => image.setTint.mock.calls[0]?.[0])
  expect(new Set(roadTints).size).toBe(4)

  const upright = { ...post(false, 300), position: { x: 300, y: 70 } }
  const [rotated] = createNightLampSprites(scene, [upright], 1)
  expect(images.at(-2)?.setRotation).toHaveBeenCalledWith(-Math.PI / 2)
  if (!rotated) throw new Error('Missing rotated lamp pool')
  expect(terrainChunkVisible(rotated.bounds, { left: 300, right: 301, top: 118, bottom: 119 })).toBe(true)
  expect(terrainChunkVisible(rotated.bounds, { left: 350, right: 351, top: 40, bottom: 41 })).toBe(false)

  createNightLampSprites(scene, [post(false, 0)], 1, 'cityscape', { webgl: false, stormDay: true })
  createNightLampSprites(scene, [post(true, 100)], 1, 'desert', { webgl: false, stormDay: true })
  expect(textures.addCanvas).toHaveBeenCalledTimes(2)
  const canvas = textures.addCanvas.mock.calls[1]?.[1]
  expect(canvas?.width).toBe(208)
  expect(canvas?.height).toBe(128)
  expect(gradient.addColorStop).toHaveBeenCalledWith(1, 'rgba(255, 174, 90, 0)')
  for (const image of images.slice(-4)) {
    expect(image.setTint).not.toHaveBeenCalled()
    expect(image.setAlpha).toHaveBeenCalledWith(0.74)
  }
})
