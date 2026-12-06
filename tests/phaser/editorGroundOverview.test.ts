// @vitest-environment jsdom
import type Phaser from 'phaser'
import { describe, expect, it, vi } from 'vitest'
import { EditorGroundOverview, editorGroundRepeatWindow, GROUND_REPEAT_SIZE } from '@/phaser/rendering/editorGroundOverview'
import { visibleGroundTiles, GROUND_TILE_SIZE } from '@/presentation/environments/groundTexture'
import { paintSnowGroundTile, SNOW_REPEAT_WORLD_SIZE } from '@/presentation/environments/snowGround'
import { getEnvironmentTileImage } from '@/presentation/environments/environmentTileImage'

vi.mock('@/presentation/environments/environmentTileImage', () => ({
  getEnvironmentTileImage: vi.fn(() => document.createElement('canvas')),
}))

const view = { centerX: -9000, centerY: 8000, width: 844, height: 390, zoom: 0.02, rotation: 0 }

describe('editor ground repeat', () => {
  it('uses the same four snow quadrants on hills and in the ground repeat', () => {
    const image = document.createElement('canvas')
    image.width = image.height = 1024
    const drawImage = vi.fn()
    const context = { drawImage } as unknown as CanvasRenderingContext2D
    for (const [x, y] of [[0, 0], [1, 0], [0, 1], [-1, -1], [2, -2]] as const) {
      paintSnowGroundTile(context, image, { x, y })
      expect(drawImage).toHaveBeenLastCalledWith(image, (x & 1) * 512, (y & 1) * 512, 512, 512, x * 256, y * 256, 256, 256)
    }
    const window = editorGroundRepeatWindow({ ...view, zoom: 1 }, SNOW_REPEAT_WORLD_SIZE)
    expect(window?.size).toBe(512)
  })

  it('repeats the existing variant hash across positive and negative world coordinates', () => {
    for (let x = -8; x <= 8; x++) {
      for (let y = -8; y <= 8; y++) {
        const variant = (tx: number, ty: number) => visibleGroundTiles({
          left: tx * GROUND_TILE_SIZE, right: tx * GROUND_TILE_SIZE,
          top: ty * GROUND_TILE_SIZE, bottom: ty * GROUND_TILE_SIZE,
        })[0]?.variant
        expect(variant(x, y)).toBe(variant(x + 8, y - 8))
      }
    }
  })

  it('covers the viewport with a bounded macro tile pool at extreme zoom', () => {
    for (const zoom of [0.35, 0.02, 0.00001]) {
      const camera = { ...view, zoom }
      const window = editorGroundRepeatWindow(camera)
      if (!window) throw new Error('Expected a valid overview')
      const { left, top, right, bottom, size, factor } = window
      expect(size).toBe(GROUND_REPEAT_SIZE * factor)
      expect(left * size).toBeLessThanOrEqual(camera.centerX - camera.width / (2 * zoom))
      expect(top * size).toBeLessThanOrEqual(camera.centerY - camera.height / (2 * zoom))
      expect((right + 1) * size).toBeGreaterThanOrEqual(camera.centerX + camera.width / (2 * zoom))
      expect((bottom + 1) * size).toBeGreaterThanOrEqual(camera.centerY + camera.height / (2 * zoom))
      expect((right - left + 1) * (bottom - top + 1)).toBeLessThanOrEqual(24)
      expect(editorGroundRepeatWindow({ ...camera, centerX: camera.centerX + 25 })?.size).toBe(size)
    }
    expect(editorGroundRepeatWindow({ ...view, zoom: 0 })).toBeUndefined()
  })

  it('registers opaque snow directly instead of composing grass and overlays', () => {
    const snow = document.createElement('canvas')
    snow.width = snow.height = 1024
    const sprite = { setOrigin: vi.fn().mockReturnThis(), setDepth: vi.fn().mockReturnThis(),
      setPosition: vi.fn().mockReturnThis(), setDisplaySize: vi.fn().mockReturnThis(),
      setVisible: vi.fn().mockReturnThis(), destroy: vi.fn() }
    const textures = { addCanvas: vi.fn(() => ({})), exists: vi.fn(() => false), remove: vi.fn() }
    const scene = { textures, add: { image: vi.fn(() => sprite) } }
    const renderer = new EditorGroundOverview(scene as unknown as Phaser.Scene)
    const calls = vi.mocked(getEnvironmentTileImage).mock.calls.length
    renderer.render({ ...view, zoom: 1 }, 'grass', false, undefined, { canvas: snow, worldSize: SNOW_REPEAT_WORLD_SIZE })
    expect(textures.addCanvas).toHaveBeenCalledExactlyOnceWith(expect.any(String), snow)
    expect(getEnvironmentTileImage).toHaveBeenCalledTimes(calls)
    expect(sprite.setDisplaySize).toHaveBeenCalledWith(512, 512)
    renderer.render({ ...view, zoom: 1 }, 'desert', false, undefined, { canvas: snow, worldSize: SNOW_REPEAT_WORLD_SIZE })
    expect(textures.addCanvas).toHaveBeenCalledTimes(1)
    renderer.destroy()
  })

  it('composites base and overlays once per material and reuses ordinary images within a zoom band', () => {
    const context = { drawImage: vi.fn(), createPattern: vi.fn(() => ({})), fillRect: vi.fn() }
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(context as unknown as CanvasRenderingContext2D)
    try {
      const makeImage = () => ({
        setOrigin: vi.fn().mockReturnThis(), setDepth: vi.fn().mockReturnThis(),
        setPosition: vi.fn().mockReturnThis(), setDisplaySize: vi.fn().mockReturnThis(),
        setVisible: vi.fn().mockReturnThis(), destroy: vi.fn(),
      })
      const images: ReturnType<typeof makeImage>[] = []
      const textures = new Map<string, HTMLCanvasElement>()
      const scene = {
        textures: {
          addCanvas: vi.fn((key: string, canvas: HTMLCanvasElement) => { textures.set(key, canvas); return {} }),
          exists: (key: string) => textures.has(key),
          remove: vi.fn((key: string) => textures.delete(key)),
        },
        add: { image: vi.fn(() => { const image = makeImage(); images.push(image); return image }) },
      }
      const renderer = new EditorGroundOverview(scene as unknown as Phaser.Scene)
      const base = document.createElement('canvas')
      base.width = base.height = 1024
      renderer.render(view, 'grass', false, base)
      const initialCount = images.length
      expect(initialCount).toBeGreaterThan(0)
      expect(initialCount).toBeLessThanOrEqual(24)
      expect(getEnvironmentTileImage).toHaveBeenCalledTimes(100)
      expect(getEnvironmentTileImage).toHaveBeenCalledWith('grass', expect.any(Number), false, true)
      expect(context.drawImage).toHaveBeenCalledWith(base, 0, 0, GROUND_TILE_SIZE, GROUND_TILE_SIZE)
      expect([...textures.values()][0]?.width).toBe(1024)
      expect(images[0]?.setDisplaySize).toHaveBeenLastCalledWith(16384, 16384)
      renderer.render({ ...view, zoom: 0.021 }, 'grass', false, base)
      expect(images).toHaveLength(initialCount)
      expect(scene.textures.addCanvas).toHaveBeenCalledTimes(1)
      renderer.render({ ...view, zoom: 0.01 }, 'grass', false, base)
      expect(scene.textures.addCanvas).toHaveBeenCalledTimes(2)
      expect(getEnvironmentTileImage).toHaveBeenCalledTimes(100)
      expect(images.slice(0, initialCount).every(image => image.destroy.mock.calls.length === 1)).toBe(true)
      const current = images.slice(initialCount)
      renderer.hide()
      expect(current.every(image => image.setVisible.mock.lastCall?.[0] === false)).toBe(true)
      renderer.render({ ...view, zoom: 0.01 }, 'grass', false, base)
      expect(current.some(image => image.setVisible.mock.lastCall?.[0] === true)).toBe(true)
      renderer.render(view, 'grass', true)
      expect(getEnvironmentTileImage).toHaveBeenLastCalledWith('grass', expect.any(Number), true, false)
      renderer.destroy()
      expect(images.every(image => image.destroy.mock.calls.length === 1)).toBe(true)
      expect(textures.size).toBe(0)
    } finally {
      getContext.mockRestore()
    }
  })
})
