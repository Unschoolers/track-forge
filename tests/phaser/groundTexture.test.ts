// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { getGrassTexture } from '@/presentation/environments/grass'
import { GROUND_TILE_SIZE, groundViewportBounds, visibleGroundTiles, visibleGroundTilesForViewport } from '@/presentation/environments/groundTexture'
import { GroundTextureRenderer } from '@/phaser/rendering/environmentRenderer'
import type Phaser from 'phaser'
import { GRASS_TILE_PADDING, getGrassTileImage } from '@/presentation/environments/grassTileImage'

afterEach(() => { vi.restoreAllMocks() })

function mockCanvas() {
  const context = { beginPath: vi.fn(), ellipse: vi.fn(), fill: vi.fn(), set fillStyle(_value: string) {}, set globalAlpha(_value: number) {} }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D)
  return context
}

function makeTileImage() {
  return { setOrigin: vi.fn().mockReturnThis(), setDepth: vi.fn().mockReturnThis(), setPosition: vi.fn().mockReturnThis(), setTexture: vi.fn().mockReturnThis(), setVisible: vi.fn().mockReturnThis() }
}

function rendererFixture() {
  mockCanvas()
  const images: ReturnType<typeof makeTileImage>[] = []
  const textures = new Set<string>()
  const addCanvas = vi.fn((key: string) => { textures.add(key) })
  const scene = {
    textures: { exists: (key: string) => textures.has(key), addCanvas },
    add: { image: vi.fn(() => {
      const image = makeTileImage()
      images.push(image)
      return image
    }) },
  }
  return { images, scene, addCanvas, renderer: new GroundTextureRenderer(scene as unknown as Phaser.Scene) }
}

describe('world ground texture', () => {
  it('selects stable tiles across negative coordinates and overlapping windows', () => {
    const a = visibleGroundTiles({ left: -260, top: -10, right: 20, bottom: 10 })
    const b = visibleGroundTiles({ left: -200, top: -10, right: 40, bottom: 10 })
    expect(a.some((tile) => tile.x === -1 && tile.y === -1)).toBe(true)
    for (const tile of b) expect(a).toContainEqual(tile)
    expect(GROUND_TILE_SIZE).toBe(256)
  })

  it('returns no tiles for an oversized window', () => {
    expect(visibleGroundTiles({ left: -5000, top: -5000, right: 5000, bottom: 5000 })).toEqual([])
  })

  it('rejects coordinates beyond safe tile indices', () => {
    const coordinate = Number.MAX_SAFE_INTEGER * GROUND_TILE_SIZE * 2
    expect(visibleGroundTiles({ left: coordinate, top: 0, right: coordinate, bottom: 1 })).toEqual([])
  })

  it('covers rotated camera corners and a margin for overlapping marks', () => {
    const bounds = groundViewportBounds({ centerX: 0, centerY: 0, width: 400, height: 200, zoom: 2, rotation: Math.PI / 2 })
    expect(bounds.left).toBeLessThan(-50)
    expect(bounds.right).toBeGreaterThan(50)
    expect(bounds.top).toBeLessThan(-100)
    expect(bounds.bottom).toBeGreaterThan(100)
  })

  it('textures standard and large PC windows at every rotation without blank ground', () => {
    for (const [width, height] of [
      [1500, 800], [1920, 1080], [2560, 1440], [3440, 1440],
      [3840, 2160], [5120, 2880],
    ] as const) {
      for (const rotation of [0, Math.PI / 8, Math.PI / 4, Math.PI / 2]) {
        for (const offset of [0, 127]) {
          const view = { centerX: offset, centerY: -offset, width, height, zoom: 1.02, minimumZoom: 1.02, rotation }
          const tiles = visibleGroundTilesForViewport(view)
          expect(tiles.length, `${width}x${height} at ${rotation} radians`).toBeGreaterThan(0)
          expect(tiles.length).toBeLessThanOrEqual(768)
          // Verify tiles genuinely cover the rendered camera, not just a token patch.
          expect(tiles).toEqual(visibleGroundTiles(groundViewportBounds(view), 768))
        }
      }
    }
    const compact = { centerX: 0, centerY: 0, width: 400, height: 300, zoom: 1, rotation: 0 }
    expect(visibleGroundTilesForViewport(compact).length).toBeGreaterThan(0)
  })

  it('keeps the mobile overview fallback and rejects extremely large desktop views', () => {
    const phone = { centerX: 0, centerY: 0, width: 844, height: 390, zoom: 0.35, rotation: 0 }
    expect(visibleGroundTilesForViewport(phone)).toEqual([])
    for (const rotation of [0, Math.PI / 4, Math.PI / 2]) {
      expect(visibleGroundTilesForViewport({ ...phone, rotation, centerX: 150 })).toEqual([])
      expect(visibleGroundTilesForViewport({
        ...phone, width: 9000, height: 6000, zoom: 1, rotation,
      })).toEqual([])
    }
  })

  it('provides deterministic grass marks for day and night', () => {
    const day = getGrassTexture(0, false)
    expect(day.length).toBeGreaterThan(0)
    expect(getGrassTexture(0, false)).toEqual(day)
    expect(getGrassTexture(0, true)).not.toEqual(day)
  })

  it('uses the known minimum zoom for an animated camera budget', () => {
    const view = { centerX: 0, centerY: 0, width: 590, height: 160, rotation: 0 }
    expect(visibleGroundTilesForViewport({ ...view, zoom: 0.37 }).length).toBeGreaterThan(0)
    for (const zoom of [0.35, 0.36, 0.37]) {
      expect(visibleGroundTilesForViewport({ ...view, zoom, minimumZoom: 0.3 })).toEqual([])
    }
  })

  it('caches padded canvas art by variant and lighting', () => {
    const context = mockCanvas()
    const image = getGrassTileImage(0, false)
    expect(image.width).toBe(GROUND_TILE_SIZE + 2 * GRASS_TILE_PADDING)
    expect(image.height).toBe(image.width)
    expect(getGrassTileImage(0, false)).toBe(image)
    expect(getGrassTileImage(0, true)).not.toBe(image)
    expect(context.ellipse).toHaveBeenCalled()
  })

  it('reuses tile images and textures, hides them on overview fallback', () => {
    const { images, scene, renderer } = rendererFixture()
    const view = { centerX: 40, centerY: 40, width: 100, height: 100, zoom: 1, rotation: 0 }
    renderer.render(view, false)
    expect(images.length).toBeGreaterThan(0)
    const count = images.length
    const calls = scene.textures.addCanvas.mock.calls.length
    renderer.render({ ...view, centerX: 41 }, false)
    expect(images.length).toBe(count)
    expect(scene.textures.addCanvas).toHaveBeenCalledTimes(calls)
    renderer.render(view, true)
    expect(scene.textures.addCanvas.mock.calls.length).toBeGreaterThan(calls)
    renderer.render({ ...view, width: 10000, height: 10000 }, true)
    expect(images.every((image) => image.setVisible.mock.lastCall?.[0] === false)).toBe(true)
    expect(images.length).toBeLessThanOrEqual(64)
    renderer.render({ ...view, width: 3840, height: 2160, zoom: 1.02, rotation: Math.PI / 4 }, false)
    expect(images.length).toBeGreaterThan(64)
    expect(images.length).toBeLessThanOrEqual(768)
    expect(images.every((image) => image.setVisible.mock.lastCall?.[0] === true)).toBe(true)
  })
  it('retries the same camera window after a failed texture registration', () => {
    const { scene, addCanvas, renderer } = rendererFixture()
    addCanvas.mockImplementationOnce(() => { throw new Error('Texture unavailable') })
    const view = { centerX: 0, centerY: 0, width: 100, height: 100, zoom: 1, rotation: 0 }
    expect(() => renderer.render(view, false)).toThrow('Texture unavailable')
    expect(() => renderer.render(view, false)).not.toThrow()
    expect(addCanvas.mock.calls.length).toBeGreaterThan(1)
    expect(scene.add.image).toHaveBeenCalled()
  })

})

it('reuses an unchanged tile window and invalidates both axes and the viewport budget', () => {
  const view = { width: 100, height: 100, centerX: -128, centerY: 128, zoom: 1, rotation: 0 }
  const first = visibleGroundTilesForViewport(view)
  expect(first).toHaveLength(1)
  const bounds = { left: 0, top: 0, right: 0, bottom: 0 }
  const moved = { ...view, centerX: -127, rotation: .01 }
  expect(visibleGroundTilesForViewport(moved, first, bounds)).toBe(first)
  expect(bounds).toEqual(groundViewportBounds(moved))
  for (const change of [{ centerX: -160 }, { centerY: 180 }, { width: 4000 }, { minimumZoom: .01 }]) {
    const next = { ...view, ...change }
    const result = visibleGroundTilesForViewport(next, first, bounds)
    expect(result).not.toBe(first)
    expect(result).toEqual(visibleGroundTilesForViewport(next))
  }
})
