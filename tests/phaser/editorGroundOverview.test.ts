// @vitest-environment jsdom
import type Phaser from 'phaser'
import { describe, expect, it, vi } from 'vitest'
import { EditorGroundOverview, editorGroundRepeatWindow, GROUND_REPEAT_SIZE } from '@/phaser/rendering/editorGroundOverview'
import { visibleGroundTiles, GROUND_TILE_SIZE } from '@/presentation/environments/groundTexture'
import { getEnvironmentTileImage } from '@/presentation/environments/environmentTileImage'

vi.mock('@/presentation/environments/environmentTileImage', () => ({
  getEnvironmentTileImage: vi.fn(() => document.createElement('canvas')),
}))

const view = { centerX: -9000, centerY: 8000, width: 844, height: 390, zoom: 0.02, rotation: 0 }

describe('editor ground repeat', () => {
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

  it('covers the viewport at extreme zoom without allocating world-sized backing surfaces', () => {
    for (const zoom of [0.35, 0.02, 0.00001]) {
      const camera = { ...view, zoom }
      const window = editorGroundRepeatWindow(camera)
      if (!window) throw new Error('Expected a valid overview')
      expect(window.x % GROUND_REPEAT_SIZE === 0).toBe(true)
      expect(window.y % GROUND_REPEAT_SIZE === 0).toBe(true)
      expect(window.x).toBeLessThanOrEqual(camera.centerX - camera.width / (2 * zoom))
      expect(window.y).toBeLessThanOrEqual(camera.centerY - camera.height / (2 * zoom))
      expect(window.x + window.width / zoom).toBeGreaterThanOrEqual(camera.centerX + camera.width / (2 * zoom))
      expect(window.y + window.height / zoom).toBeGreaterThanOrEqual(camera.centerY + camera.height / (2 * zoom))
      expect(window.width).toBeLessThan(camera.width + 800)
      expect(window.height).toBeLessThan(camera.height + 800)
      expect(editorGroundRepeatWindow({ ...camera, centerX: camera.centerX + 25 })?.width).toBe(window.width)
    }
    expect(editorGroundRepeatWindow({ ...view, zoom: 0 })).toBeUndefined()
  })

  it('reuses one full-resolution repeat and one HD base through zoom and pan, then releases them', () => {
    const context = { drawImage: vi.fn() }
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(context as unknown as CanvasRenderingContext2D)
    try {
      const makeSprite = () => ({
        setOrigin: vi.fn().mockReturnThis(), setDepth: vi.fn().mockReturnThis(),
        setPosition: vi.fn().mockReturnThis(), setSize: vi.fn().mockReturnThis(),
        setScale: vi.fn().mockReturnThis(), setTileScale: vi.fn().mockReturnThis(),
        setVisible: vi.fn().mockReturnThis(), destroy: vi.fn(),
      })
      const sprites: ReturnType<typeof makeSprite>[] = []
      const textures = new Map<string, HTMLCanvasElement>()
      const scene = {
        textures: {
          addCanvas: vi.fn((key: string, canvas: HTMLCanvasElement) => { textures.set(key, canvas); return {} }),
          exists: (key: string) => textures.has(key),
          remove: vi.fn((key: string) => textures.delete(key)),
        },
        add: { tileSprite: vi.fn(() => { const sprite = makeSprite(); sprites.push(sprite); return sprite }) },
      }
      const renderer = new EditorGroundOverview(scene as unknown as Phaser.Scene)
      const base = { key: 'hd-base', width: 1024 }
      renderer.render(view, 'grass', false, base)
      expect(sprites).toHaveLength(2)
      expect(context.drawImage).toHaveBeenCalledTimes(100)
      expect(getEnvironmentTileImage).toHaveBeenCalledWith('grass', expect.any(Number), false, true)
      expect([...textures.values()][0]?.width).toBe(GROUND_REPEAT_SIZE)
      expect(sprites[0]?.setTileScale).toHaveBeenLastCalledWith(view.zoom)
      expect(sprites[1]?.setTileScale).toHaveBeenLastCalledWith(view.zoom / 4)
      renderer.render({ ...view, zoom: 0.01, centerX: 10000 }, 'grass', false, base)
      expect(sprites).toHaveLength(2)
      expect(scene.textures.addCanvas).toHaveBeenCalledTimes(1)
      renderer.hide()
      expect(sprites.every(sprite => sprite.setVisible.mock.lastCall?.[0] === false)).toBe(true)
      renderer.render(view, 'grass', false, base)
      expect(sprites.every(sprite => sprite.setVisible.mock.lastCall?.[0] === true)).toBe(true)
      renderer.render(view, 'grass', true)
      expect(sprites).toHaveLength(3)
      expect(sprites[0]?.destroy).toHaveBeenCalledOnce()
      expect(sprites[1]?.destroy).toHaveBeenCalledOnce()
      expect(getEnvironmentTileImage).toHaveBeenLastCalledWith('grass', expect.any(Number), true, false)
      renderer.destroy()
      expect(sprites[2]?.destroy).toHaveBeenCalledOnce()
      expect(textures.size).toBe(0)
    } finally {
      getContext.mockRestore()
    }
  })
})
