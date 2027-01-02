// @vitest-environment jsdom

import { mockCanvasContexts } from '../fixtures/visualCanvas'
import type Phaser from 'phaser'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GroundTextureRenderer, ensureGroundTexture, prepareGroundAtlas, type GroundAtlasTextures } from '@/phaser/rendering/environmentRenderer'
import { getEnvironmentBitmapArt, type EnvironmentBitmapArt } from '@/presentation/environments/meadowBitmapArt'
import { getEnvironmentTileImage } from '@/presentation/environments/environmentTileImage'
import { GROUND_TILE_SIZE, visibleGroundTilesForViewport } from '@/presentation/environments/groundTexture'

vi.mock('@/presentation/environments/meadowBitmapArt', () => ({
  getEnvironmentBitmapArt: vi.fn(),
}))
vi.mock('@/presentation/environments/environmentTileImage', () => ({
  getEnvironmentTileImage: vi.fn(),
}))

describe('HD ground rendering', () => {
  it('registers the native base once, retains independent overlays and draws at the original world scale', () => {
    const base = document.createElement('canvas')
    base.width = base.height = 1024
    const overlay = document.createElement('canvas')
    overlay.width = overlay.height = 384
    vi.mocked(getEnvironmentBitmapArt).mockReturnValue({ highResolutionGround: base } as EnvironmentBitmapArt)
    vi.mocked(getEnvironmentTileImage).mockReturnValue(overlay)

    const registered = new Map<string, HTMLCanvasElement>()
    const textures = {
      exists: (key: string) => registered.has(key),
      addCanvas: vi.fn((key: string, canvas: HTMLCanvasElement) => { registered.set(key, canvas) }),
    }
    const makeImage = () => ({
      texture: { key: '' },
      setOrigin: vi.fn().mockReturnThis(),
      setDepth: vi.fn().mockReturnThis(),
      setDisplaySize: vi.fn().mockReturnThis(),
      setTexture: vi.fn().mockReturnThis(),
      setPosition: vi.fn().mockReturnThis(),
      setVisible: vi.fn().mockReturnThis(),
    })
    const images: ReturnType<typeof makeImage>[] = []
    const scene = {
      textures,
      add: { image: vi.fn(() => { const image = makeImage(); images.push(image); return image }) },
    }
    const renderer = new GroundTextureRenderer(scene as unknown as Phaser.Scene)
    const view = { centerX: 128, centerY: 128, width: 100, height: 100, zoom: 1, rotation: 0 }
    renderer.render(view, false, 'cityscape')
    ensureGroundTexture(textures as unknown as Parameters<typeof ensureGroundTexture>[0], 'cityscape', 1, false)

    const baseKey = 'trackforge-cityscape-hd-base-day'
    expect(textures.addCanvas.mock.calls.filter(([key]) => key === baseKey)).toEqual([[baseKey, base]])
    expect(getEnvironmentTileImage).toHaveBeenCalledWith('cityscape', 1, false, true)
    expect(images).toHaveLength(2)
    const [baseImage, overlayImage] = images
    expect(baseImage?.setDisplaySize).toHaveBeenCalledWith(GROUND_TILE_SIZE, GROUND_TILE_SIZE)
    expect(baseImage?.setPosition).toHaveBeenCalledWith(0, 0)
    expect(overlayImage?.setPosition).toHaveBeenCalledWith(-64, -64)
    const lowTextures = { exists: vi.fn(() => false), addCanvas: vi.fn() }
    expect(ensureGroundTexture(lowTextures as unknown as Parameters<typeof ensureGroundTexture>[0], 'cityscape', 1, false, true)).toBe('trackforge-cityscape-1-day')
    expect(lowTextures.addCanvas).toHaveBeenCalledExactlyOnceWith('trackforge-cityscape-1-day', overlay)
    expect(getEnvironmentTileImage).toHaveBeenLastCalledWith('cityscape', 1, false, false)
    renderer.render(view, false, 'cityscape', true)
    expect(baseImage?.setVisible).toHaveBeenLastCalledWith(false)
    expect(overlayImage?.setVisible).toHaveBeenLastCalledWith(true)
    renderer.render(view, false, 'cityscape')
    expect(baseImage?.setVisible).toHaveBeenLastCalledWith(true)
    renderer.render({ ...view, width: 10000, height: 10000 }, false, 'cityscape')
    expect(images.every(image => image.setVisible.mock.lastCall?.[0] === false)).toBe(true)
  })
})

describe('race ground texture sheet', () => {
  afterEach(() => vi.restoreAllMocks())

  function fixture() {
    const drawImage = vi.fn()
    mockCanvasContexts(() => ({ drawImage }))
    const registered = new Set<string>()
    const base = document.createElement('canvas')
    base.width = base.height = 1024
    vi.mocked(getEnvironmentBitmapArt).mockReturnValue({ highResolutionGround: base } as EnvironmentBitmapArt)
    const art = document.createElement('canvas')
    art.width = art.height = 384
    vi.mocked(getEnvironmentTileImage).mockReturnValue(art)
    const add = vi.fn(() => ({ source: {} }))
    const texture = { has: () => true, add }
    const create = vi.fn((key: string, _canvas: HTMLCanvasElement) => { registered.add(key); return texture })
    const addCanvas = vi.fn((key: string) => { registered.add(key); return texture })
    const addSpriteSheet = vi.fn(() => texture)
    const remove = vi.fn((key: string) => registered.delete(key))
    const textures = { exists: (key: string) => registered.has(key), create, addCanvas, addSpriteSheet, remove } as unknown as GroundAtlasTextures
    return { textures, create, add, addCanvas, addSpriteSheet, drawImage, remove }
  }

  it('slices all eight padded variants and draws the prepared frames in tile order on a separate layer', () => {
    const { textures, create, add, addCanvas, addSpriteSheet, drawImage } = fixture()
    expect(Array.from(prepareGroundAtlas(textures, 'grass', false))).toHaveLength(8)
    expect(addCanvas).not.toHaveBeenCalled()
    expect(create).toHaveBeenCalledTimes(2)
    expect(add).toHaveBeenCalledExactlyOnceWith('__BASE', 0, 0, 0, 1024, 1024)
    const [key, sheet] = create.mock.calls[1] ?? []
    expect(sheet).toMatchObject({ width: 1544, height: 772 })
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 1159, 387, 384, 384)
    expect(addSpriteSheet).toHaveBeenCalledWith('', expect.anything(), {
      frameWidth: 384, frameHeight: 384, margin: 1, spacing: 2, endFrame: 7,
    })
    const frames: string[] = []
    const image = () => ({
      texture: { key: '' },
      setOrigin() { return this }, setDepth() { return this }, setPosition() { return this },
      setDisplaySize() { return this }, setVisible() { return this },
      setTexture(texture: string, frame: string) { if (texture === key) frames.push(frame) },
    })
    const scene = { textures, add: { image } } as unknown as Phaser.Scene
    const renderer = new GroundTextureRenderer(scene, false, undefined, 'none', textures)
    const view = { centerX: 128, centerY: -128, width: 411, height: 891, zoom: 1.1, rotation: .5 }
    renderer.render(view, false)
    expect(frames).toEqual(visibleGroundTilesForViewport(view).map(tile => String((tile.y & 1) * 4 + (tile.x & 3))))
    expect(frames.length).toBeGreaterThan(1)
    expect(create).toHaveBeenCalledTimes(2)
    expect(addCanvas).not.toHaveBeenCalled()
    expect(addSpriteSheet).toHaveBeenCalledOnce()
    renderer.destroy()
    expect(Array.from(prepareGroundAtlas(textures, 'grass', false))).toHaveLength(0)
  })

  it('culls only fully outside ground quads and preserves overlapping padded art across camera changes', () => {
    const { textures } = fixture()
    const image = (x: number, y: number) => {
      const sprite = {
        x, y, visible: true, texture: { key: '' },
        setOrigin() { return this }, setDepth() { return this }, setDisplaySize() { return this },
        setPosition(nextX: number, nextY: number) { this.x = nextX; this.y = nextY; return this },
        setVisible(visible: boolean) { this.visible = visible; return this },
        setTexture: vi.fn(),
      }
      return sprite
    }
    const images: ReturnType<typeof image>[] = []
    const scene = { textures, add: { image(x: number, y: number) {
      const sprite = image(x, y)
      images.push(sprite)
      return sprite
    } } } as unknown as Phaser.Scene
    const renderer = new GroundTextureRenderer(scene, false, undefined, 'none', textures)
    const view = { centerX: 180, centerY: 100, width: 100, height: 100, zoom: 1, rotation: 0 }
    renderer.render(view, false)
    const base = images.find(sprite => sprite.x === 256 && sprite.y === 0)
    const overlay = images.find(sprite => sprite.x === 192 && sprite.y === -64)
    if (!base || !overlay) throw new Error('Missing neighboring ground tiles')
    expect(base.visible).toBe(false)
    expect(overlay.visible).toBe(true)
    const before = base.setTexture.mock.calls.length
    // The same padded tiles are retained; turning and panning can reveal the
    // neighbor without rebinding artwork or disturbing overlapping paint order.
    renderer.render({ ...view, centerX: 198, rotation: Math.PI / 4 }, false)
    expect(base.visible).toBe(true)
    expect(overlay.visible).toBe(true)
    expect(base.setTexture.mock.calls.length).toBe(before)
    renderer.render({ ...view, centerX: 198, zoom: 1.3, rotation: Math.PI / 4 }, false)
    expect(base.visible).toBe(false)
    expect(overlay.visible).toBe(true)
    renderer.render({ ...view, width: 10000, height: 10000 }, false)
    expect(images.every(sprite => !sprite.visible)).toBe(true)
  })

  it('replaces the cached sheet when switching environments and keeps an interrupted bake private', () => {
    const { textures, create, addCanvas, remove } = fixture()
    const partial = prepareGroundAtlas(textures, 'grass', false, true)
    partial.next()
    partial.return('cancelled')
    expect(addCanvas).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()
    for (const environment of ['grass', 'desert', 'cityscape', 'kids-room', 'grass'] as const) {
      expect(Array.from(prepareGroundAtlas(textures, environment, false, true))).toHaveLength(8)
      expect(getEnvironmentTileImage).toHaveBeenLastCalledWith(environment, 7, false, false)
    }
    expect(create).toHaveBeenCalledTimes(5)
    expect(addCanvas).not.toHaveBeenCalled()
    expect(remove).toHaveBeenCalledTimes(4)
  })

  it('releases a base that failed to bind and retries before preparing the sheet', () => {
    const { textures, add, remove } = fixture()
    add.mockImplementationOnce(() => { throw new Error('Base registration failed') })
    expect(() => Array.from(prepareGroundAtlas(textures, 'grass', true))).toThrow('Base registration failed')
    expect(remove).toHaveBeenCalledExactlyOnceWith('trackforge-grass-hd-base-night')
    expect(Array.from(prepareGroundAtlas(textures, 'grass', true))).toHaveLength(8)
    expect(add).toHaveBeenCalledTimes(2)
  })

  it('retries failed frame registration and keeps low-quality and night artwork separate', () => {
    const { textures, addSpriteSheet, remove } = fixture()
    addSpriteSheet.mockImplementationOnce(() => { throw new Error('Invalid sheet') })
    const prepare = (night: boolean, low: boolean) => Array.from(prepareGroundAtlas(textures, 'grass', night, low))
    expect(() => prepare(false, true)).toThrow('Invalid sheet')
    expect(remove).toHaveBeenCalledOnce()
    expect(prepare(false, true)).toHaveLength(8)
    expect(prepare(false, false)).toHaveLength(8)
    expect(prepare(true, false)).toHaveLength(8)
    expect(prepare(true, false)).toHaveLength(0)
    expect(remove).toHaveBeenCalledTimes(3)
    expect(prepare(false, false)).toHaveLength(8)
  })
})
