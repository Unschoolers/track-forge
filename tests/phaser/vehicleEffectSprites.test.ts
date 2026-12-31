import Phaser from 'phaser'
import { expect, it, vi } from 'vitest'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'
import { prepareVehicleLightTextures, VehicleLightRenderer } from '@/phaser/rendering/vehicleLightRenderer'
import { prepareVehicleShadowTextures, VehicleShadowRenderer } from '@/phaser/rendering/vehicleShadowRenderer'
import { transformVehicleLights } from '@/phaser/rendering/vehicleRenderer'

vi.mock('phaser', () => ({ default: { Scene: class {} } }))
vi.mock('@/presentation/vehicleBitmapArt', async importOriginal => ({
  ...await importOriginal<typeof import('@/presentation/vehicleBitmapArt')>(),
  getVehicleBitmap: () => ({}),
}))

function sprite(key: string) {
  return {
    texture: { key }, depth: 0, visible: true,
    setTexture(value: string) { this.texture.key = value },
    setVisible(value: boolean) { this.visible = value },
    setDepth(value: number) { this.depth = value },
    setAlpha: vi.fn().mockReturnThis(), setRotation: vi.fn().mockReturnThis(),
    setPosition: vi.fn().mockReturnThis(), setDisplaySize: vi.fn().mockReturnThis(),
    setBlendMode: vi.fn(), destroy: vi.fn(),
  }
}

function fixture() {
  const images: ReturnType<typeof sprite>[] = []
  const scene = new Phaser.Scene()
  Object.assign(scene, {
    textures: { exists: () => true },
    add: { image(_x: number, _y: number, key: string) {
      const image = sprite(key)
      images.push(image)
      return image
    } },
  })
  return { scene, images }
}

it('reuses shadows across decks and hides the contact patch in flight', () => {
  const { scene, images } = fixture()
  const layer = new VehicleShadowRenderer(scene)
  const shadow = { car: 'blue' as const, center: { x: 20, y: 10 }, angle: .5, width: 20, length: 40, alpha: .27 }
  layer.draw(shadow, false)
  layer.draw(shadow, false)
  layer.endFrame()
  expect(images[0]?.depth).toBe(WORLD_RENDER_DEPTH.vehicleShadow)
  layer.draw({ ...shadow, car: 'red' }, true)
  layer.endFrame()
  expect(images).toHaveLength(2)
  expect(images[0]?.texture.key).toBe('trackforge-vehicle-soft-shadow-red')
  expect(images[0]?.depth).toBeGreaterThan(WORLD_RENDER_DEPTH.structureWall)
  expect(images[0]?.depth).toBeLessThan(WORLD_RENDER_DEPTH.upperVehicle)
  expect(images[1]?.visible).toBe(false)
  layer.draw(shadow, false)
  layer.draw(shadow, false)
  layer.endFrame()
  expect(images[1]?.visible).toBe(true)
  expect(images[0]?.texture.key).toBe('trackforge-vehicle-soft-shadow-blue')
  layer.destroy()
  for (const image of images) expect(image.destroy).toHaveBeenCalledOnce()
})

it('culls each projected shadow only when the complete feathered quad misses the viewport', () => {
  const { scene, images } = fixture()
  const layer = new VehicleShadowRenderer(scene)
  const viewport = { left: 0, right: 100, top: -100, bottom: 100 }
  const shadow = { car: 'blue' as const, center: { x: -24, y: 0 }, angle: 0, width: 20, length: 40, alpha: .27 }
  // The opaque footprint misses the view, but its feathered texture does not.
  layer.draw(shadow, false, viewport)
  layer.draw({ ...shadow, angle: Math.PI / 2 }, true, viewport)
  layer.endFrame()
  expect(images).toHaveLength(1)
  expect(images[0]?.visible).toBe(true)
  expect(images[0]?.setDisplaySize).toHaveBeenCalledWith(40 * 128 / 104, 20 * 72 / 48)
  layer.draw({ ...shadow, center: { x: -100, y: 0 } }, false, viewport)
  layer.endFrame()
  expect(images[0]?.visible).toBe(false)
  // Without a viewport, player and Nearby shadows retain their original behavior.
  layer.draw({ ...shadow, center: { x: -100, y: 0 } }, true)
  layer.endFrame()
  expect(images[0]?.visible).toBe(true)
})

it('keeps lamp sprites across braking and hides all four after the car finishes', () => {
  const { scene, images } = fixture()
  const layer = new VehicleLightRenderer(scene, 1)
  const lights = transformVehicleLights('blue', { x: 4, y: 2, angle: .4 }, false)
  layer.render([lights])
  const rear = images[2]
  if (!rear) throw new Error('Missing left taillight')
  expect(rear.setPosition).toHaveBeenCalledWith(lights.taillights[0].x, lights.taillights[0].y)
  expect(rear.setAlpha).toHaveBeenCalledWith(.2)
  layer.render([{ ...lights, braking: true }])
  expect(images).toHaveLength(4)
  expect(rear.setBlendMode).toHaveBeenCalledExactlyOnceWith(1)
  expect(rear.setAlpha).toHaveBeenLastCalledWith(.42)
  expect(rear.setDisplaySize.mock.calls[1]?.[0]).toBeGreaterThan(rear.setDisplaySize.mock.calls[0]?.[0])
  layer.render([])
  expect(images.every(image => !image.visible)).toBe(true)
})

it('reserves vehicle effects off-list, preserving first-use ordering and destroying unclaimed sprites', () => {
  const { scene, images } = fixture()
  const reserved: ReturnType<typeof sprite>[] = []
  const lateImage = vi.fn()
  Object.assign(scene, {
    make: { image: ({ key, add }: { key: string; add: boolean }) => {
      expect(add).toBe(false)
      const image = sprite(key)
      reserved.push(image)
      return image
    } },
    add: { image: lateImage, existing: (image: ReturnType<typeof sprite>) => images.push(image) },
  })
  const lightsRenderer = new VehicleLightRenderer(scene, 1)
  const shadows = new VehicleShadowRenderer(scene)
  lightsRenderer.reserveVehicles(2)
  shadows.reserveVehicles(2, true)
  expect(reserved).toHaveLength(10)
  expect(images).toHaveLength(0)
  const light = transformVehicleLights('blue', { x: 4, y: 2, angle: .4 }, false)
  const shadow = { car: 'red' as const, center: { x: 20, y: 10 }, angle: .5, width: 20, length: 40, alpha: .27 }
  shadows.draw(shadow, true)
  shadows.endFrame()
  lightsRenderer.render([light])
  expect(lateImage).not.toHaveBeenCalled()
  expect(images.map(image => image.texture.key)).toEqual([
    'trackforge-vehicle-soft-shadow-red', 'trackforge-headlight-glow', 'trackforge-headlight-glow',
    'trackforge-taillight-glow', 'trackforge-taillight-glow',
  ])
  expect(images[0]?.setPosition).toHaveBeenCalledWith(20, 10)
  expect(images[1]?.setPosition).toHaveBeenCalledWith(light.headlights[0].x, light.headlights[0].y)
  lightsRenderer.destroy()
  shadows.destroy()
  for (const image of reserved) expect(image.destroy).toHaveBeenCalledOnce()
})

it('warms shared shadow and fixture texture registrations once before scene construction', () => {
  const keys = new Set<string>()
  const refresh = vi.fn()
  const ctx = { save: vi.fn(), restore: vi.fn(), drawImage: vi.fn(), fillRect: vi.fn(),
    createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })) }
  const textures = {
    exists: (key: string) => keys.has(key),
    createCanvas: (key: string) => {
      keys.add(key)
      return { context: ctx, refresh }
    },
  } as unknown as Phaser.Textures.TextureManager
  const scene = { textures } as unknown as Phaser.Scene
  prepareVehicleLightTextures(textures)
  expect([...prepareVehicleShadowTextures(textures)]).toHaveLength(4)
  expect(keys.size).toBe(6)
  expect(refresh).toHaveBeenCalledTimes(6)
  new VehicleLightRenderer(scene, 1)
  new VehicleShadowRenderer(scene)
  expect(refresh).toHaveBeenCalledTimes(6)
})
