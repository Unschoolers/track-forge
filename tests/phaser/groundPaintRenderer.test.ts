// @vitest-environment jsdom

import Phaser from 'phaser'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { activeTexturePaint } from '@/domain/track/environmentAppearance'
import { PAINT_GRID, PAINT_SAMPLES, type TextureChunk } from '@/domain/track/texturePaint'
import { GroundTextureRenderer } from '@/phaser/rendering/environmentRenderer'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'
import * as paintMaterials from '@/presentation/environments/grassPaintMaterials'
import * as paintArt from '@/presentation/environments/texturePaint'
import { requireFixture } from '../fixtures/requireFixture'

vi.mock('@/presentation/environments/meadowBitmapArt', () => ({ getEnvironmentBitmapArt: () => undefined }))
vi.mock('@/presentation/environments/environmentTileImage', () => ({ getEnvironmentTileImage: () => document.createElement('canvas') }))
vi.mock('phaser', () => ({ default: { Scene: class {} } }))

const view = { centerX: -128, centerY: 128, width: 100, height: 100, zoom: 1, rotation: 0 }
const chunk = (x: number): TextureChunk => ({ x, y: 0, data: 'B'.repeat(PAINT_GRID * PAINT_GRID) })

function sprite(x: number, y: number, texture: string) {
  return {
    x, y, texture, visible: true,
    setOrigin: vi.fn().mockReturnThis(),
    setDepth: vi.fn().mockReturnThis(),
    setDisplaySize: vi.fn().mockReturnThis(),
    setPosition: vi.fn().mockReturnThis(),
    setTexture: vi.fn().mockReturnThis(),
    setVisible(visible: boolean) { this.visible = visible; return this },
    destroy: vi.fn(),
  }
}

function setup({ drawMaterials = false } = {}) {
  const clearRect = vi.fn<CanvasRenderingContext2D['clearRect']>()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
  vi.mocked(HTMLCanvasElement.prototype.getContext, { partial: true }).mockImplementation(function (this: HTMLCanvasElement) {
    return {
      canvas: this, clearRect, save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), rect: vi.fn(), clip: vi.fn(),
      drawImage: vi.fn(), fillRect: vi.fn(), putImageData: vi.fn(), scale: vi.fn(), translate: vi.fn(), rotate: vi.fn(),
      createImageData: vi.fn((width: number, height: number) => new ImageData(width, height)),
      moveTo: vi.fn(), quadraticCurveTo: vi.fn(), stroke: vi.fn(),
      arc: vi.fn(), fill: vi.fn(), createPattern: vi.fn(() => ({ setTransform: vi.fn() })),
    }
  })
  const paint = vi.spyOn(paintArt, 'paintTextureChunk')
  if (!drawMaterials) paint.mockImplementation(() => {})
  const textures = new Map<string, { update: ReturnType<typeof vi.fn> }>()
  const scene = {
    textures: {
      addCanvas: vi.fn(),
      create: (key: string, canvas: HTMLCanvasElement) => {
        const source = { update: vi.fn() }
        textures.set(key, source)
        return {
          add(name: string, index: number, x: number, y: number, width: number, height: number) {
            expect([name, index, x, y, width, height]).toEqual(['__BASE', 0, 0, 0, canvas.width, canvas.height])
            return { source }
          },
        }
      },
      exists: (key: string) => textures.has(key),
      remove: (key: string) => textures.delete(key),
    },
    add: { image: vi.fn(sprite) },
  }
  const renderer = new GroundTextureRenderer(Object.assign(new Phaser.Scene(), scene))
  const sprites = () => scene.add.image.mock.results.map(result => result.value)
    .filter(image => image.texture.startsWith('trackforge-painted-ground-'))
  return { renderer, paint, sprites, textures, clearRect }
}

describe('painted ground rendering', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('keeps painted ground world-aligned, under the grid and visible on overview fallback without repainting when panned', () => {
    const { renderer, paint, sprites } = setup()
    const paintData = [chunk(-1), chunk(4)]
    renderer.render(view, false, 'grass', true, paintData)
    expect(paint).toHaveBeenCalledTimes(2)
    const near = requireFixture(sprites()[0])
    const far = requireFixture(sprites()[1])
    expect(near).toMatchObject({ x: -256, y: 0, visible: true })
    expect(near.setDisplaySize).toHaveBeenCalledWith(256, 256)
    expect(near.setDepth).toHaveBeenCalledWith(WORLD_RENDER_DEPTH.ground + 1)
    expect(far.visible).toBe(false)
    renderer.render({ ...view, centerX: 1152 }, false, 'grass', true, paintData)
    expect(near.visible).toBe(false)
    expect(far.visible).toBe(true)
    renderer.render({ ...view, width: 10_000, height: 10_000 }, false, 'grass', true, paintData)
    expect(near.visible).toBe(true)
    expect(far.visible).toBe(true)
    expect(paint).toHaveBeenCalledTimes(2)
  })

  it('switches material palettes without retaining old paint sprites', () => {
    const { renderer, paint, sprites } = setup()
    const data = [chunk(-1)]
    renderer.render(view, false, 'grass', true, data)
    const grass = requireFixture(sprites()[0])
    renderer.render(view, false, 'cityscape', true, data)
    expect(grass.destroy).toHaveBeenCalledOnce()
    expect(paint).toHaveBeenLastCalledWith(expect.anything(), data[0], expect.any(Number), false, { paint: data, environment: 'cityscape' })
  })

  it('renders a negative tile coordinate in all four palettes and restores Meadow on switch', () => {
    vi.stubGlobal('ImageData', class {
      readonly data: Uint8ClampedArray
      constructor(readonly width: number, readonly height: number) {
        this.data = new Uint8ClampedArray(width * height * 4)
      }
    })
    const material = vi.spyOn(paintMaterials, 'environmentPaintMaterial').mockReturnValue(document.createElement('canvas'))
    const { renderer, sprites } = setup({ drawMaterials: true })
    const tile = chunk(-1)
    const appearance = {
      texturePaint: [tile],
      cityscapeAppearance: { texturePaint: [{ ...tile, data: 'f'.repeat(PAINT_SAMPLES) }] },
      desertAppearance: { texturePaint: [{ ...tile, data: 'Pfv'.repeat(PAINT_SAMPLES).slice(0, PAINT_SAMPLES) }] },
      kidsRoomAppearance: { texturePaint: [{ ...tile, data: 'v'.repeat(PAINT_SAMPLES) }] },
    }

    renderer.render(view, false, 'grass', true, activeTexturePaint(appearance))
    const meadow = requireFixture(sprites().at(-1))
    renderer.render(view, true, 'desert', true, activeTexturePaint({ ...appearance, environmentId: 'desert' }))
    const desert = requireFixture(sprites().at(-1))
    expect(meadow.destroy).toHaveBeenCalledOnce()
    expect(desert).toMatchObject({ x: -256, y: 0, visible: true })

    renderer.render(view, false, 'cityscape', true, activeTexturePaint({ ...appearance, environmentId: 'cityscape' }))
    const city = requireFixture(sprites().at(-1))
    expect(desert.destroy).toHaveBeenCalledOnce()
    renderer.render(view, false, 'kids-room', true, activeTexturePaint({ ...appearance, environmentId: 'kids-room' }))
    const room = requireFixture(sprites().at(-1))
    expect(city.destroy).toHaveBeenCalledOnce()
    expect(room).toMatchObject({ x: -256, y: 0, visible: true })
    renderer.render(view, false, 'grass', true, activeTexturePaint(appearance))
    expect(room.destroy).toHaveBeenCalledOnce()
    expect(material.mock.calls).toEqual([
      [0, true, 'grass'], [0, false, 'desert'], [1, false, 'desert'], [2, false, 'desert'],
      [1, true, 'cityscape'], [2, true, 'kids-room'], [0, true, 'grass'],
    ])
  })

  it('refreshes changed tiles and facing borders, reuses their textures and releases erased and hidden paint', () => {
    const { renderer, paint, sprites, textures, clearRect } = setup()
    const first = chunk(-1)
    const second = chunk(0)
    const third = chunk(6)
    renderer.render(view, false, 'grass', true, [first, second, third])
    const tileCanvas = requireFixture(paint.mock.calls[0]?.[0].canvas)
    const [firstSprite, secondSprite, thirdSprite] = sprites()
    const interior = { ...first, data: `${first.data.slice(0, PAINT_GRID + 1)}C${first.data.slice(PAINT_GRID + 2)}` }
    const changed = { ...interior, data: `${interior.data.slice(0, -1)}C` }
    paint.mockClear()
    renderer.render(view, false, 'grass', true, [interior, second, third])
    expect(paint.mock.calls.map(([, tile]) => tile)).toEqual([interior])
    paint.mockClear()
    clearRect.mockClear()
    renderer.render(view, false, 'grass', true, [changed, second, third])
    expect(paint.mock.calls.map(([, tile]) => tile)).toEqual([changed, second])
    const tileBounds = [0, 0, tileCanvas.width, tileCanvas.height]
    expect(clearRect.mock.calls).toEqual([tileBounds, tileBounds])
    expect(textures.get(requireFixture(firstSprite).texture)?.update).toHaveBeenCalledTimes(2)
    expect(textures.get(requireFixture(secondSprite).texture)?.update).toHaveBeenCalledOnce()
    expect(textures.get(requireFixture(thirdSprite).texture)?.update).not.toHaveBeenCalled()
    expect(sprites()).toHaveLength(3)

    renderer.render(view, true, 'grass', true, [second, third])
    expect(firstSprite?.destroy).toHaveBeenCalledOnce()
    expect(textures.has(requireFixture(firstSprite).texture)).toBe(false)
    expect(paint.mock.calls.slice(-2).map(([, tile, , night]) => [tile, night])).toEqual([[second, true], [third, true]])
    const room = { environmentId: 'kids-room', texturePaint: [second, third] } as const
    renderer.render(view, true, room.environmentId, true, activeTexturePaint(room))
    expect(secondSprite?.destroy).toHaveBeenCalledOnce()
    expect(thirdSprite?.destroy).toHaveBeenCalledOnce()
    expect([...textures.keys()].some(key => key.startsWith('trackforge-painted-ground-'))).toBe(false)
  })
})
