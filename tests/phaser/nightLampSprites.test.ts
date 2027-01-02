// @vitest-environment jsdom
import { createEffectGraphics } from '../fixtures/visualGraphics'
import { afterEach, expect, it, vi } from 'vitest'
import type Phaser from 'phaser'
import { type LampPost, renderLampPosts } from '@/phaser/rendering/lampPostRenderer'
import { createNightLampSprites, nightRainLampTint } from '@/phaser/rendering/nightRenderer'
import { raceBoundsVisibility } from '@/phaser/rendering/raceTileVisibility'
import { collectNearbyBatches, type StaticWorldBatch, terrainChunkVisible, updateVisibleGraphics } from '@/phaser/rendering/raceTerrainChunks'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'

const post = (bridge: boolean, x: number): LampPost => ({
  position: { x: x + 30, y: 40 }, roadAnchor: { x, y: 40 },
  side: 1, height: 18, baseHeight: 0, terrainHeight: 0,
  shadowEnd: { x, y: 40 }, bridge, pathDistance: x, spacing: 150,
})

afterEach(() => vi.restoreAllMocks())

function lampScene() {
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
  return { scene, textures, texture, context, gradient, images, addImage }
}

it('retains a pool at the screen edge and retires both sprites when its padded window moves away', () => {
  const { scene, images } = lampScene()
  const lamps = createNightLampSprites(scene, [post(false, 0), post(false, 800)], 1, 'kids-room')
  const nearby: StaticWorldBatch[] = []
  collectNearbyBatches(lamps, { left: -200, top: -200, right: 200, bottom: 200 }, nearby)
  expect(nearby).toEqual([lamps[0]])
  expect(images.map(image => image.visible)).toEqual([true, true, false, false])
  const view = { centerX: 140, centerY: 40, width: 140, height: 20, zoom: 1, rotation: 0 }
  expect(updateVisibleGraphics(nearby, raceBoundsVisibility(view))).toBe(1)
  expect(updateVisibleGraphics(nearby, raceBoundsVisibility({ ...view, rotation: Math.PI / 2 }))).toBe(0)
  expect(images.every(image => !image.visible)).toBe(true)
  expect(updateVisibleGraphics(nearby, raceBoundsVisibility(view))).toBe(1)
  expect(images.map(image => image.visible)).toEqual([true, true, false, false])
  collectNearbyBatches(lamps, { left: 600, top: -200, right: 1000, bottom: 200 }, nearby)
  expect(nearby).toEqual([lamps[1]])
  expect(images.slice(0, 2).every(image => !image.visible)).toBe(true)
})

it('bakes shared additive artwork once, submits two sprites per lamp and culls both together', () => {
  const { scene, textures, texture, context, gradient, images, addImage } = lampScene()
  expect(createNightLampSprites(scene, [], 1)).toEqual([])
  expect(textures.addCanvas).not.toHaveBeenCalled()
  const batches = createNightLampSprites(scene, [post(false, 0), post(true, 150)], 1)
  expect(textures.addCanvas).toHaveBeenCalledTimes(1)
  expect(context.createRadialGradient).toHaveBeenCalledTimes(4)
  expect(context.createRadialGradient).toHaveBeenNthCalledWith(1, 48 - 46 * 0.36, 48, 0, 48, 48, 46)
  expect(gradient.addColorStop).toHaveBeenCalledWith(1, 'rgba(255, 255, 255, 0)')
  expect(context.fillRect).toHaveBeenCalledTimes(4)
  expect(texture.add).toHaveBeenCalledTimes(4)
  expect(addImage.mock.calls.map(call => call[3])).toEqual(['road', 'fixture', 'bridge-road', 'bridge-fixture'])
  expect(images.map(image => image.setDisplaySize.mock.calls[0])).toEqual([
    [96 * 1.7 * 1.16, 96 * 0.9 * 1.19],
    [36, 36],
    [112 * 1.7 * 1.08, 112 * 0.9 * 1.19],
    [36, 36],
  ])
  expect(images[0]?.setRotation).toHaveBeenCalledWith(Math.PI)
  expect(images.map(image => image.setDepth.mock.calls[0]?.[0])).toEqual([
    WORLD_RENDER_DEPTH.vehicleShadow - 0.01,
    WORLD_RENDER_DEPTH.nightLight - 0.01,
    WORLD_RENDER_DEPTH.upperVehicle - 0.01,
    WORLD_RENDER_DEPTH.nightLight - 0.01,
  ])
  for (const image of images) expect(image.setBlendMode).toHaveBeenCalledWith(1)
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
  expect(terrainChunkVisible(rotated.bounds, { left: 335, right: 336, top: 40, bottom: 41 })).toBe(true)
  expect(terrainChunkVisible(rotated.bounds, { left: 265, right: 266, top: 40, bottom: 41 })).toBe(true)
  expect(terrainChunkVisible(rotated.bounds, { left: 355, right: 356, top: 40, bottom: 41 })).toBe(false)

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

it('uses one neutral atlas for all storm colors in WebGL', () => {
  const { scene, textures, images } = lampScene()
  for (const environment of ['grass', 'desert', 'cityscape', 'kids-room'] as const) {
    createNightLampSprites(scene, [post(false, 0)], 1, environment, { stormNight: 'wet' })
    expect(images.at(-1)?.setTint).toHaveBeenCalledWith(nightRainLampTint(environment))
  }
  expect(images[0]?.setTint).toHaveBeenCalledWith(0xffa142)
  expect(images[2]?.setTint).toHaveBeenCalledWith(0xff802c)
  expect(images[4]?.setTint).toHaveBeenCalledWith(0x62ceff)
  expect(images[6]?.setTint).toHaveBeenCalledWith(0xbd65ff)

  createNightLampSprites(scene, [post(false, 0)], 1, 'grass', { stormNight: 'snow' })
  expect(images).toHaveLength(10)
  expect(textures.addCanvas).toHaveBeenCalledTimes(1)
  expect(images[8]?.setTint).toHaveBeenCalledWith(0xffa232)
  expect(images[8]?.setAlpha).toHaveBeenCalledWith(0.96)
  expect(images[8]?.setDisplaySize).toHaveBeenCalledWith(96 * 1.7 * 1.23, 96 * 0.9 * 1.42)
  expect(images[9]?.setTint).toHaveBeenCalledWith(0xff9827)
})

it('aligns the halo with the bulb painted above the footing and stem', () => {
  const { scene, addImage } = lampScene()
  const lamp = post(false, 0)
  const graphics = createEffectGraphics()
  createNightLampSprites(scene, [lamp], 1, 'desert', { stormNight: 'snow' })
  renderLampPosts(graphics as unknown as Phaser.GameObjects.Graphics, [lamp], true, 0xff9827)

  const bulb = graphics.fillCircle.mock.calls.at(-1)
  expect(graphics.fillCircle).toHaveBeenNthCalledWith(1, lamp.position.x, lamp.position.y, 1.45)
  expect(addImage.mock.calls[1]?.slice(0, 2)).toEqual(bulb?.slice(0, 2))
  expect(graphics.fillStyle).toHaveBeenLastCalledWith(0xff9827, 1)
})

it('bakes tinted Canvas rain by environment and shares warm Canvas snow between environments', () => {
  const { scene, textures, gradient, images } = lampScene()
  for (const environment of ['kids-room', 'grass'] as const) {
    createNightLampSprites(scene, [post(false, 0)], 1, environment, { webgl: false, stormNight: 'wet' })
    createNightLampSprites(scene, [post(true, 100)], 1, environment, { webgl: false, stormNight: 'snow' })
  }
  expect(textures.addCanvas).toHaveBeenCalledTimes(3)
  expect(gradient.addColorStop).toHaveBeenCalledWith(1, 'rgba(189, 101, 255, 0)')
  expect(gradient.addColorStop).toHaveBeenCalledWith(1, 'rgba(255, 162, 50, 0)')
  expect(images).toHaveLength(8)
  for (const image of images) expect(image.setTint).not.toHaveBeenCalled()
})
