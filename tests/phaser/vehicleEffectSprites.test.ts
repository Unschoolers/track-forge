import Phaser from 'phaser'
import { expect, it, vi } from 'vitest'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'
import { VehicleLightRenderer } from '@/phaser/rendering/vehicleLightRenderer'
import { VehicleShadowRenderer } from '@/phaser/rendering/vehicleShadowRenderer'
import { transformVehicleLights } from '@/phaser/rendering/vehicleRenderer'

vi.mock('phaser', () => ({ default: { Scene: class {} } }))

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
