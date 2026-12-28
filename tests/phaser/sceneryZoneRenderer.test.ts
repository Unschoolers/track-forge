import { beforeEach, expect, it, vi } from 'vitest'
import type Phaser from 'phaser'
import { createEditorState } from '@/domain/editor/editorState'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { SceneryZoneRenderer } from '@/phaser/rendering/sceneryZoneRenderer'
import { chooseZoneChunkDivisor, planZoneChunks, zoneChunkTextureBounds } from '@/phaser/rendering/sceneryZoneRendererChunks'
import { EditorZoneLayer } from '@/phaser/rendering/zoneSceneLayer'
import { groundViewportBounds } from '@/presentation/environments/groundTexture'
import type { ZoneItem } from '@/presentation/environments/zonePlacement'

const { canvasContext, createStamp, drawArt } = vi.hoisted(() => ({
  canvasContext: { drawImage: vi.fn(), save: vi.fn(), restore: vi.fn(), translate: vi.fn(), rotate: vi.fn(), setTransform: vi.fn() },
  createStamp: vi.fn(() => ({})),
  drawArt: vi.fn(),
}))

vi.mock('@/presentation/environments/meadowBitmapArt', () => ({
  createArtCanvas: (width: number, height: number) => ({ canvas: { width, height }, context: canvasContext }),
}))
vi.mock('@/presentation/environments/zoneArt', () => ({ drawZoneArt: drawArt }))
vi.mock('@/presentation/environments/zoneStamps', () => ({
  ZONE_STAMP_SCALE: 1.5,
  createZoneStamp: createStamp,
  zoneSpriteRotation: (item: ZoneItem) => item.feature === 'crowd' ? item.angle : 0,
}))

const fern: ZoneItem = { x: 128, y: 128, size: 34, kind: 'forest', feature: 'shrub', phase: 0, variant: 0, angle: 0 }
const crowd: ZoneItem = { ...fern, size: 70, kind: 'spectators', feature: 'crowd', angle: Math.PI / 4 }

class ImageStub {
  visible = true
  readonly setFrame = vi.fn()
  readonly destroy = vi.fn()
  readonly setRotation = vi.fn(() => this)
  readonly setDepth = vi.fn(() => this)
  readonly setDisplaySize = vi.fn(() => this)
  readonly setVisible = vi.fn((visible: boolean) => { this.visible = visible })
}

function rendererFixture() {
  const camera = { width: 200, height: 100, zoom: 1, scrollX: 0, scrollY: 80, rotation: 0 }
  const textures = { create: vi.fn(() => ({ add: vi.fn(() => true) })), remove: vi.fn() }
  const images: ImageStub[] = []
  const add = { image: vi.fn(() => {
    const image = new ImageStub()
    images.push(image)
    return image
  }) }
  const scene = { add, textures, cameras: { main: camera } }
  return { scene, renderer: new SceneryZoneRenderer(scene), camera, textures, images, add }
}

beforeEach(() => vi.clearAllMocks())

it('clips crossing artwork into adjacent signed chunks without allocating empty space', () => {
  const detail = { ...fern, x: -5, y: -128 }
  const opposite = { ...crowd, x: 10_000, y: 128 }
  const chunks = planZoneChunks([detail, opposite])
  expect([...chunks.keys()]).toEqual(['-1:-1', '0:-1', '38:0', '39:0'])
  expect(chunks.get('-1:-1')?.bounds.right).toBe(0)
  expect(chunks.get('0:-1')?.bounds.left).toBe(0)
  expect(chunks.get('-1:-1')?.items).toEqual([detail])
  expect(chunks.get('0:-1')?.items).toEqual([detail])
  expect(chooseZoneChunkDivisor(chunks)).toBe(0.5)
  expect(zoneChunkTextureBounds({ left: -37, top: -256, right: 0, bottom: -226 }, 2 / 3).right).toBe(0)
})

function dispersedTrees(count: number): ZoneItem[] {
  return Array.from({ length: count }, (_, index) => ({ ...fern, x: index * 512 + 128, size: 108, feature: 'tree' }))
}

it('reduces texture resolution for dispersed max-budget scenery', () => {
  const chunks = planZoneChunks(dispersedTrees(1024))
  const divisor = chooseZoneChunkDivisor(chunks)
  expect(chunks.size).toBe(1024)
  expect(divisor).toBeGreaterThan(0.5)
  let bytes = 0
  for (const chunk of chunks.values()) {
    const { left, top, right, bottom } = zoneChunkTextureBounds(chunk.bounds, divisor)
    bytes += (Math.round((right - left) / divisor) + 2) * (Math.round((bottom - top) / divisor) + 2) * 4
  }
  expect(bytes).toBeLessThanOrEqual(22 * 1024 * 1024)
})

it('rebuilds only edited static chunks and removes all textures and images on release', () => {
  const { renderer, textures, images } = rendererFixture()
  const far = { ...fern, x: 900 }
  const items = [fern, far]
  renderer.render(items, false, false)
  expect(textures.create).toHaveBeenCalledTimes(2)
  renderer.render(items, false, false)
  expect(textures.create).toHaveBeenCalledTimes(2)
  renderer.render([{ ...fern, x: 130 }, far], false, false)
  expect(textures.create).toHaveBeenCalledTimes(3)
  expect(textures.remove).toHaveBeenCalledTimes(1)
  expect(images[1]?.destroy).not.toHaveBeenCalled()
  renderer.destroy()
  expect(textures.remove).toHaveBeenCalledTimes(3)
  expect(images.every(image => image.destroy.mock.calls.length === 1)).toBe(true)
})

it('rebuilds committed editor scenery after its textures are released for Drive', () => {
  const { scene, textures, images } = rendererFixture()
  const sceneryZones = Array.from({ length: 16 }, (_, index) => ({
    x: index % 4, y: Math.floor(index / 4), kind: 'forest' as const, density: 100, seed: 73,
  }))
  const editor = createEditorState([], [], undefined, undefined, { sceneryZones })
  const snapshot = { editor, currentTrack: null }
  const geometry = vi.fn(() => buildTrackGeometry(editor))
  const layer = new EditorZoneLayer(scene as unknown as Phaser.Scene, geometry)
  layer.render(snapshot)
  const initial = images.slice()
  expect(initial.length).toBeGreaterThan(0)

  layer.render({ ...snapshot, editor: { ...editor } })
  expect(geometry).toHaveBeenCalledOnce()
  expect(images).toHaveLength(initial.length)

  layer.destroy()
  expect(textures.remove).toHaveBeenCalledTimes(initial.length)
  expect(initial.every(image => image.destroy.mock.calls.length === 1)).toBe(true)

  layer.render(snapshot)
  expect(geometry).toHaveBeenCalledTimes(2)
  expect(images).toHaveLength(initial.length * 2)
  expect(images.slice(initial.length).every(image => image.visible)).toBe(true)
})

it('draws shared poses directly to the atlas and skips updates offscreen without further drawing or uploads', () => {
  const { renderer, textures, images, camera } = rendererFixture()
  const far = { ...crowd, x: 900, phase: 0.5 }
  renderer.render([crowd, far], false, true)
  expect(drawArt).toHaveBeenCalledTimes(4)
  expect(createStamp).not.toHaveBeenCalled()
  expect(textures.create).toHaveBeenCalledTimes(1)
  expect(textures.create).toHaveBeenCalledWith(expect.any(String), { width: 648, height: 162 })
  expect(canvasContext.setTransform).toHaveBeenNthCalledWith(1, 160 / 108, 0, 0, 160 / 108, 80, 80)
  expect(canvasContext.setTransform).toHaveBeenNthCalledWith(4, 160 / 108, 0, 0, 160 / 108, 566, 80)
  expect(images[0]?.setDisplaySize).toHaveBeenCalledWith(crowd.size * 1.08, crowd.size * 1.08)
  expect(images[0]?.setRotation).toHaveBeenCalledWith(crowd.angle)
  renderer.update(200)
  expect(images[0]?.setFrame).toHaveBeenCalledWith('crowd:0:1', false, false)
  expect(images[1]?.setFrame).not.toHaveBeenCalled()
  camera.scrollX = far.x - 100
  renderer.update(400)
  expect(images[0]?.setFrame).toHaveBeenCalledTimes(1)
  expect(images[1]?.setFrame).toHaveBeenCalledWith('crowd:0:0', false, false)
  expect(drawArt).toHaveBeenCalledTimes(4)
  expect(canvasContext.drawImage).not.toHaveBeenCalled()
  expect(textures.create).toHaveBeenCalledTimes(1)
  renderer.destroy()
  expect(textures.remove).toHaveBeenCalledTimes(1)
  expect(images.every(image => image.destroy.mock.calls.length === 1)).toBe(true)
})

it('keeps runtime-oriented art at its fixed heading when animation is disabled', () => {
  const { renderer, textures, images } = rendererFixture()
  renderer.render([crowd], true, false)
  expect(createStamp).toHaveBeenCalledWith(crowd, true, 0)
  expect(canvasContext.rotate).toHaveBeenCalledWith(crowd.angle)
  renderer.update(800)
  expect(textures.create).toHaveBeenCalledTimes(1)
  expect(images[0]?.setFrame).not.toHaveBeenCalled()
})

it('keeps wetlands static and wraps each spectator variant after four 180 ms poses', () => {
  const { renderer, textures, images } = rendererFixture()
  const lilies = { ...fern, kind: 'wetlands', feature: 'lilies' } as const
  const fans = [0, 1, 2, 3].map(variant => ({ ...crowd, variant }))
  renderer.render([lilies, ...fans], false, true)
  const [pads, ...spectators] = images
  expect(spectators).toHaveLength(fans.length)
  expect(createStamp).toHaveBeenCalledExactlyOnceWith(lilies, false, 0)
  expect(textures.create).toHaveBeenCalledWith(expect.any(String), { width: 972, height: 486 })
  for (const { variant } of fans) {
    for (const frame of [0, 1, 2, 3]) {
      expect(drawArt).toHaveBeenCalledWith(canvasContext, 'crowd', variant, frame, false)
    }
  }
  for (const elapsed of [0, 179, 180, 359, 360, 539, 540, 719, 720]) renderer.update(elapsed)
  expect(pads?.setFrame).not.toHaveBeenCalled()
  for (const [variant, sprite] of spectators.entries()) {
    expect(sprite.setFrame.mock.calls).toEqual([1, 2, 3, 0].map(frame => [`crowd:${variant}:${frame}`, false, false]))
  }
  expect(drawArt).toHaveBeenCalledTimes(16)
  expect(textures.create).toHaveBeenCalledTimes(2)
})

it('culls dispersed static artwork for a rotated race camera and does no upload as it moves', () => {
  const { renderer, textures, images, camera } = rendererFixture()
  renderer.render(dispersedTrees(1024), false, false)
  camera.rotation = Math.PI / 3
  const windowForCamera = () => {
    const { scrollX, scrollY, width, height, zoom, rotation } = camera
    return groundViewportBounds({ centerX: scrollX + width / 2, centerY: scrollY + height / 2, width, height, zoom, rotation })
  }
  const window = windowForCamera()
  renderer.updateWindow(window)
  expect(images.filter(image => image.visible)).toEqual([images[0]])
  const toggleTotal = images.reduce((total, image) => total + image.setVisible.mock.calls.length, 0)
  renderer.updateWindow(window)
  expect(images.reduce((total, image) => total + image.setVisible.mock.calls.length, 0)).toBe(toggleTotal)
  camera.scrollX = 500 * 512
  renderer.updateWindow(windowForCamera())
  expect(images.filter(image => image.visible)).toEqual([images[500]])
  expect(textures.create).toHaveBeenCalledTimes(1024)
})

it('releases an incomplete texture and can retry the same zone plan', () => {
  const { renderer, textures, images } = rendererFixture()
  textures.create.mockReturnValueOnce({ add: vi.fn(() => false) })
  const items = [fern]
  expect(() => renderer.render(items, false, false)).toThrow('Could not register scenery zone tile frame')
  expect(textures.remove).toHaveBeenCalledTimes(1)
  expect(images).toHaveLength(0)
  renderer.render(items, false, false)
  expect(textures.create).toHaveBeenCalledTimes(2)
  expect(images).toHaveLength(1)
})
