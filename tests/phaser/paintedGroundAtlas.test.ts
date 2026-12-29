// @vitest-environment jsdom
import Phaser from 'phaser'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { RacePresentationPreparation } from '@/phaser/rendering/racePresentationPreparation'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PAINT_SAMPLES, type TextureChunk } from '@/domain/track/texturePaint'
import { GroundTextureRenderer, prepareRaceGround } from '@/phaser/rendering/environmentRenderer'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'
import { createGroundCellArt } from '@/presentation/environments/groundCellArt'
import { repaintGroundPaintTile } from '@/presentation/environments/groundPaintLayer'
import { visibleGroundTilesForViewport } from '@/presentation/environments/groundTexture'

vi.mock('@/presentation/environments/meadowBitmapTiles', () => ({ createRaceBitmapLayers: () => undefined }))
vi.mock('phaser', () => ({ default: { Scene: class {} } }))
vi.mock('@/presentation/environments/groundCellArt', () => ({
  createGroundCellArt: vi.fn(() => ({ cells: [document.createElement('canvas')], index: () => 0 })),
}))
vi.mock('@/presentation/environments/groundPaintLayer', () => ({ repaintGroundPaintTile: vi.fn() }))
vi.mock('@/presentation/environments/meadowBitmapArt', () => ({
  prepareEnvironmentBitmapArt: function* () {},
  getEnvironmentBitmapArt: () => ({ highResolutionGround: document.createElement('canvas') }),
}))

function image(_x: number, _y: number, key: string) {
  return {
    texture: { key }, visible: true, x: 0, y: 0,
    setOrigin() { return this },
    setDepth: vi.fn().mockReturnThis(),
    setTexture: vi.fn().mockReturnThis(),
    setDisplaySize: vi.fn().mockReturnThis(),
    setVisible(visible: boolean) { this.visible = visible; return this },
    setPosition(x: number, y: number) { this.x = x; this.y = y; return this },
  }
}

function fixture() {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
  vi.mocked(HTMLCanvasElement.prototype.getContext, { partial: true }).mockImplementation(function (this: HTMLCanvasElement) {
    const context: Pick<CanvasRenderingContext2D, 'canvas' | 'drawImage' | 'clearRect'> = {
      canvas: this, drawImage: vi.fn(), clearRect: vi.fn(),
    }
    return context
  })
  const pages = new Set<string>()
  const sheet = { has: () => true, add: vi.fn(() => ({ source: {} })) }
  const upload = vi.fn((key: string) => { pages.add(key); return sheet })
  const textures = {
    addCanvas: vi.fn((key: string) => { pages.add(key); return sheet }),
    exists: (key: string) => pages.has(key),
    create: upload, remove: vi.fn((key: string) => pages.delete(key)), addSpriteSheet: vi.fn(() => sheet),
  }
  const add = { image: vi.fn(image) }
  const scene = Object.assign(new Phaser.Scene(), { textures, add })
  const renderer = new GroundTextureRenderer(scene, false, undefined, 'wet', scene.textures)
  return { scene, renderer, pages, textures, upload, add }
}

const view = { centerX: -128, centerY: 128, width: 100, height: 100, zoom: 1, rotation: 0 }
const chunk = (x: number): TextureChunk => ({ x, y: 0, data: 'P'.repeat(PAINT_SAMPLES) })
const paint = [chunk(-1), chunk(4)]
const options = { lowQuality: false, wet: true, paint }

afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks() })

describe('immutable painted race ground', () => {
  it('resumes prewarm and substitutes the existing decoration sprite without any paint pass while driving', () => {
    const { scene, renderer, textures, upload, pages, add } = fixture()
    const preview = prepareRaceGround(scene.textures, 'grass', false, options)
    preview.next()
    renderer.render(view, false, 'grass', false, paint)
    expect(preview.next().done).toBe(true)
    expect(createGroundCellArt).toHaveBeenCalledExactlyOnceWith(false, true, true, 'grass')
    expect(visibleGroundTilesForViewport(view)).toHaveLength(1)
    expect(add.image).toHaveBeenCalledTimes(2)
    const sprite = add.image.mock.results[1]?.value
    expect(sprite.setDepth).toHaveBeenCalledWith(WORLD_RENDER_DEPTH.ground)
    expect(sprite.setDisplaySize).toHaveBeenCalledWith(256, 256)
    expect(sprite).toMatchObject({ x: -256, y: 0 })
    const [baseTexture, variantPage, paintedPage] = upload.mock.calls.map(([key]) => key)
    expect(baseTexture).toBe('trackforge-grass-hd-base-day')
    expect(sprite.setTexture).toHaveBeenLastCalledWith(paintedPage, '0')
    renderer.render({ ...view, centerX: 128 }, false, 'grass', false, paint)
    expect(sprite.setTexture).toHaveBeenLastCalledWith(variantPage, '0')
    renderer.render({ ...view, centerX: 1152 }, false, 'grass', false, paint)
    expect(sprite.setTexture).toHaveBeenLastCalledWith(paintedPage, '1')
    for (let i = 0; i < 100; i++) renderer.render({ ...view, centerX: i * 12, rotation: i / 10 }, false, 'grass', false, paint)
    const base = add.image.mock.results[0]?.value
    expect(base.setTexture).not.toHaveBeenCalled()
    expect(base.visible).toBe(sprite.visible)
    expect(repaintGroundPaintTile).toHaveBeenCalledTimes(paint.length)
    expect(repaintGroundPaintTile).toHaveBeenCalledWith(expect.anything(), { chunk: paint[1], paint, night: false, wet: true, environment: 'grass' })
    expect(upload).toHaveBeenCalledTimes(3)
    expect(textures.addSpriteSheet).toHaveBeenCalledTimes(2)
    expect(textures.addCanvas).not.toHaveBeenCalled()
    renderer.destroy()
    expect(pages).toEqual(new Set(['trackforge-grass-hd-base-day']))
  })

  it('releases a superseded preview and rebakes changed masks even with identical geometry', () => {
    const { renderer, scene, textures, pages } = fixture()
    Array.from(prepareRaceGround(scene.textures, 'grass', false, options))
    const changed = [chunk(-1)]
    renderer.render(view, true, 'grass', true, changed)
    expect(textures.remove).toHaveBeenCalledTimes(2)
    expect(createGroundCellArt).toHaveBeenLastCalledWith(true, false, true, 'grass')
    renderer.render(view, true, 'grass', true, [chunk(4)])
    expect(textures.remove).toHaveBeenCalledTimes(4)
    renderer.destroy()
    expect(pages.size).toBe(1)
  })

  it('cleans partial uploads on failure and retries the same window', () => {
    const { renderer, pages, textures } = fixture()
    textures.addSpriteSheet.mockImplementationOnce(() => { throw new Error('failed registration') })
    expect(() => renderer.render(view, false, 'grass', false, paint)).toThrow('failed registration')
    expect(pages.size).toBe(1)
    renderer.render(view, false, 'grass', false, paint)
    expect(pages.size).toBe(3)
    renderer.destroy()
    expect(pages.size).toBe(1)
  })
})

function schedulePreview(completed: boolean) {
  const { scene, renderer, pages, upload, textures } = fixture()
  const queue: (() => void)[] = []
  let time = 0
  const preparation = new RacePresentationPreparation(
    task => { queue.push(task); return () => {} },
    () => completed ? 0 : ++time * 4,
    error => { throw error },
  )
  const geometry = buildTrackGeometry(createStarterTrack(asTrackId('paint-preview'), 0))
  const ground = { textures: scene.textures, atlasTextures: scene.textures, width: 390, height: 844, paint }
  const cancel = preparation.prepare(geometry, 'grass', false, ground, 'wet')
  queue.shift()?.()
  if (!completed) queue.shift()?.()
  return { renderer, pages, upload, textures, queue, preparation, cancel, geometry, ground }
}

describe('paint preview ownership', () => {
  it.each([true, false])('releases the uploaded pages when setup closes (completed=%s)', completed => {
    const { cancel, queue, pages, upload } = schedulePreview(completed)
    expect(upload).toHaveBeenCalledTimes(completed ? 3 : 2)
    cancel()
    queue.shift()?.()
    expect(pages).toEqual(new Set(['trackforge-grass-hd-base-day']))
  })

  it('discards previous paint even when the next selection is snow', () => {
    const { preparation, geometry, ground, pages } = schedulePreview(true)
    preparation.prepare(geometry, 'grass', false, ground, 'snow')
    expect(pages).toEqual(new Set(['trackforge-grass-hd-base-day']))
    preparation.cancel()
  })

  it('moves a partial bake to the launching scene exactly once', () => {
    const { renderer, pages, preparation, cancel, upload } = schedulePreview(false)
    preparation.handoff()
    cancel()
    renderer.render(view, false, 'grass', false, paint)
    expect(upload).toHaveBeenCalledTimes(3)
    expect(createGroundCellArt).toHaveBeenCalledTimes(1)
    renderer.destroy()
    expect(pages.size).toBe(1)
  })
})
