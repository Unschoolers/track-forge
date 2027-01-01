import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'
import { asTrackId, type Track } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { beforeEach, expect, it, vi } from 'vitest'
import type Phaser from 'phaser'
import { createEditorState } from '@/domain/editor/editorState'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { zoneRaceCoverage } from '@/phaser/rendering/sceneryZoneRaceCoverage'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { raceBoundsVisibility } from '@/phaser/rendering/raceTileVisibility'
import { SceneryZoneRenderer } from '@/phaser/rendering/sceneryZoneRenderer'
import { CHUNK_TEXTURE_BUDGET, chooseZoneChunkDivisor, planZoneChunks, zoneChunkTextureBounds, zoneChunkTextureBytes } from '@/phaser/rendering/sceneryZoneRendererChunks'
import { zoneMaskSelection } from '@/phaser/rendering/textureBrushCursor'
import { EditorZoneLayer, raceZonePreview, raceZones } from '@/phaser/rendering/zoneSceneLayer'
import { LEGACY_ZONE_CELLS } from '@/domain/track/sceneryZones'
import * as presentation from '@/presentation/environments/zonePresentation'
import { paintCityLayer } from '@/presentation/environments/cityscape/cityRelief'
import { groundViewportBounds } from '@/presentation/environments/groundTexture'
import { DESERT_FEATURES, isDesertFeature } from '@/presentation/environments/desert/catalog'
import type { RoomAction } from '@/presentation/environments/kidsRoom/roomActions'
import type { Subject } from '@/presentation/environments/kidsRoom/roomAtlas'
import { createZonePlacement, MAX_ZONE_ITEM_SIZE, type ZoneItem } from '@/presentation/environments/zonePlacement'
import { zoneItemWindow, zoneStampBounds } from '@/presentation/environments/zoneViewBounds'

const { canvasContext, createStamp, createReliefBase, createCityBase, createDistrictBody, createMeadowBase, createRoomBase, createTowerBase, drawArt, drawCraneStamp, outpostMotion, tilePixels } = vi.hoisted(() => ({
  canvasContext: {
    putImageData: vi.fn(), createRadialGradient: () => ({ addColorStop: vi.fn() }), createLinearGradient: () => ({ addColorStop: vi.fn() }),
    arc: vi.fn(), stroke: vi.fn(), ellipse: vi.fn(), scale: vi.fn(), beginPath: vi.fn(), closePath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), fill: vi.fn(), fillRect: vi.fn(), drawImage: vi.fn(), save: vi.fn(), restore: vi.fn(), translate: vi.fn(), rotate: vi.fn(), setTransform: vi.fn(), rect: vi.fn(), clip: vi.fn() },
  tilePixels: vi.fn((width: number, height: number) => new Uint8ClampedArray(width * height * 4).fill(255)),
  createStamp: vi.fn(() => ({})),
  createReliefBase: vi.fn(() => ({ width: 256, height: 256 })),
  createCityBase: vi.fn(() => ({})),
  createDistrictBody: vi.fn(() => ({})),
  createMeadowBase: vi.fn(() => ({})),
  createRoomBase: vi.fn(() => ({})),
  createTowerBase: vi.fn(() => ({})),
  drawArt: vi.fn(),
  drawCraneStamp: vi.fn(),
  outpostMotion: vi.fn(),
}))

vi.mock('@/presentation/environments/meadowBitmapArt', () => ({
  createArtCanvas: (width: number, height: number) => {
    const canvas = { width, height }
    return { canvas, context: {
      ...canvasContext, canvas,
      getImageData: () => ({ width, height, data: tilePixels(width, height) }),
    } }
  },
}))
vi.mock('@/presentation/environments/sceneryBitmapArt', async importOriginal => {
  const sheet = { width: 1024, height: 1024 }
  return { ...await importOriginal<typeof import('@/presentation/environments/sceneryBitmapArt')>(), desertSheet: () => sheet }
})
vi.mock('@/presentation/environments/zoneArt', () => ({ drawZoneArt: drawArt }))
vi.mock('@/presentation/environments/desert/outpostLighting', async importOriginal => ({
  ...await importOriginal<typeof import('@/presentation/environments/desert/outpostLighting')>(), outpostMotion,
}))
vi.mock('@/presentation/environments/zoneStamps', () => ({
  ZONE_STAMP_SCALE: 1.5,
  createZoneStamp: createStamp,
  createReliefBase,
  createCityBase,
  createDistrictBody,
  createMeadowBase,
  createRoomBase,
  createTowerBase,
  drawCraneStamp,
  zoneSpriteRotation: (item: ZoneItem) => item.feature === 'crowd' || item.feature === 'casino' || item.feature.endsWith('-block') ? item.angle : 0,
}))
vi.mock('@/presentation/environments/meadow/meadowAtlas', async original => ({
  ...await original<typeof import('@/presentation/environments/meadow/meadowAtlas')>(),
  meadowAtlas: function* () {
    return {
      canvas: { width: 256, height: 256 },
      plan: () => ({ panels: [{ x: 0, y: 0, w: 80, h: 80, lift: 12, frames: [{ u: 0, v: 0, w: 1, h: 1 }], motion: 'wind' }] }),
    }
  },
}))
vi.mock('@/presentation/environments/kidsRoom/roomAtlas', async original => {
  const atlas = await original<typeof import('@/presentation/environments/kidsRoom/roomAtlas')>()
  return {
    ...atlas,
    roomAtlas: function* (items: readonly Subject[], night: boolean) {
      const { plans, page } = atlas.planRoomAtlas(items, night)
      yield
      return { canvas: { width: page.width, height: page.height }, plans }
    },
  }
})
vi.mock('@/presentation/environments/cityscape/cityRelief', async original => ({
  ...await original<typeof import('@/presentation/environments/cityscape/cityRelief')>(),
  paintCityLayer: vi.fn(),
}))
vi.mock('@/presentation/environments/reliefAtlas', async importOriginal => ({
  ...await importOriginal<typeof import('@/presentation/environments/reliefAtlas')>(),
  reliefAtlas: function* () {
    return {
      canvas: { width: 256, height: 256 },
      frame: () => ({ u: 0, v: 0, w: 0.5, h: 0.5 }),
    }
  },
}))
vi.mock('@/presentation/environments/cityscape/towerAtlas', async original => ({
  ...await original<typeof import('@/presentation/environments/cityscape/towerAtlas')>(),
  towerAtlas: function* () {
    return {
      canvas: { width: 256, height: 256 },
      frame: () => ({ u: 0, v: 0, w: 0.5, h: 0.5 }),
    }
  },
}))

const fern: ZoneItem = { x: 128, y: 128, size: 34, kind: 'forest', feature: 'shrub', phase: 0, variant: 0, angle: 0 }
const crowd: ZoneItem = { ...fern, size: 70, kind: 'spectators', feature: 'crowd', angle: Math.PI / 4 }

class ImageStub {
  visible = true
  x: number
  y: number

  constructor(x: number, y: number) { this.x = x; this.y = y }
  readonly setFrame = vi.fn()
  readonly destroy = vi.fn()
  readonly setRotation = vi.fn(() => this)
  readonly setDepth = vi.fn((_depth: number) => this)
  readonly setDisplaySize = vi.fn(() => this)
  readonly setPosition = vi.fn((x: number, y: number) => { this.x = x; this.y = y; return this })
  readonly setTexture = vi.fn(() => this)
  readonly setVisible = vi.fn((visible: boolean) => { this.visible = visible; return this })
}

class MeshStub {
  visible = true
  useOrderedIndices = false
  indicesOrdered: number[] | null = null

  constructor(readonly vertices: number[]) {}

  readonly setVisible = vi.fn((visible: boolean) => { this.visible = visible; return this })
  readonly setDepth = vi.fn((_depth: number) => this)
  readonly setRotation = vi.fn((_rotation: number) => this)
  readonly setScale = vi.fn((_scale: number) => this)
  readonly destroy = vi.fn()
}

function rendererFixture(canvas = false, environment?: TrackEnvironmentId) {
  const camera = { width: 200, height: 100, zoom: 1, scrollX: 0, scrollY: 80, rotation: 0 }
  const setTrim = vi.fn()
  const textures = { create: vi.fn((_key: string, _canvas: HTMLCanvasElement) => ({
    add: vi.fn((_name: string, _source: number, _x: number, _y: number, _width: number, _height: number): { setTrim: typeof setTrim } | null => ({ setTrim })),
  })), remove: vi.fn() }
  const images: ImageStub[] = []
  const add = { image: vi.fn((x: number, y: number, _key: string, _frame: string) => {
    const image = new ImageStub(x, y)
    images.push(image)
    return image
  }), mesh2d: vi.fn((_x: number, _y: number, _key: string, _vertices: number[], _indices: number[]) => new MeshStub(_vertices)) }
  const scene = { add, textures, renderer: canvas ? { type: 1 } : { type: 2, gl: {} }, cameras: { main: camera } }
  const renderer = new SceneryZoneRenderer(scene, environment)
  const view = () => ({
    centerX: camera.scrollX + camera.width / 2, centerY: camera.scrollY + camera.height / 2,
    width: camera.width, height: camera.height, zoom: camera.zoom, rotation: camera.rotation,
  })
  const windowForCamera = () => groundViewportBounds(view())
  const render = (items: readonly ZoneItem[], night: boolean, animate: boolean) => {
    renderer.render(items, night, animate)
    renderer.updateWindow(windowForCamera())
  }
  return { scene, renderer, render, camera, view, windowForCamera, textures, images, add, setTrim }
}

beforeEach(() => vi.clearAllMocks())

function expectOverCars(sprite: MeshStub | ImageStub | undefined) {
  const depth = sprite?.setDepth.mock.calls.at(-1)?.[0]
  expect(depth).toBeGreaterThan(WORLD_RENDER_DEPTH.lowerRaceEffect)
  expect(depth).toBeLessThan(WORLD_RENDER_DEPTH.structureDeck)
}

function expectUnderCars(sprite: MeshStub | ImageStub | undefined) {
  expect(sprite?.setDepth.mock.calls.at(-1)?.[0]).toBeLessThan(WORLD_RENDER_DEPTH.vehicleShadow)
}

it('exposes race zone item references only for prepared race scenery', () => {
  const { renderer, render, windowForCamera } = rendererFixture()
  const raceItems: readonly ZoneItem[] = [fern, crowd]

  expect(renderer.raceItems).toBeUndefined()
  render(raceItems, false, false)
  expect(renderer.raceItems).toBe(raceItems)
  expect(renderer.raceItems?.[0]).toBe(fern)
  expect(renderer.raceItems?.[1]).toBe(crowd)

  renderer.renderPlacement({ itemsIn: () => raceItems }, false, windowForCamera())
  expect(renderer.raceItems).toBeUndefined()

  render(raceItems, false, false)
  expect(renderer.raceItems).toBe(raceItems)
  renderer.destroy()
  expect(renderer.raceItems).toBeUndefined()
})

it.each([false, true])('keeps tree crowns over cars and their bed below in a WebGL race, night=%s', night => {
  const { render, renderer, images, add } = rendererFixture(false, 'grass')
  const pine: ZoneItem = { ...fern, kind: 'dark-forest', feature: 'pine', size: 100, x: -5 }
  const lilies: ZoneItem = { ...fern, feature: 'lilies', kind: 'wetlands' }
  render([pine, lilies], night, true)
  for (const image of images) expectUnderCars(image)
  expectOverCars(add.mesh2d.mock.results[0]?.value)
  expectUnderCars(add.mesh2d.mock.results[1]?.value)
  expect(renderer.covers({ x: -2, y: pine.y })).toBe(true)
  expect(renderer.covers({ x: 4, y: pine.y })).toBe(true)
  expect(renderer.covers({ x: 52, y: pine.y })).toBe(false)
  expect(renderer.covers(lilies)).toBe(false)
  renderer.destroy()
  expect(renderer.covers(pine)).toBe(false)
})

it.each([[false, false], [true, true]])('separates mixed still tiles without new uploads, Canvas=%s', (canvas, animate) => {
  const { renderer, render, images, textures, camera, windowForCamera, add } = rendererFixture(canvas, 'grass')
  const tree: ZoneItem = { ...fern, x: 64, feature: 'tree', size: 64 }
  render([tree, fern, { ...fern, x: 900 }, { ...tree, x: 1600 }], false, animate)
  expect(textures.create).toHaveBeenCalledTimes(3)
  expect(add.mesh2d).not.toHaveBeenCalled()
  expect(images).toHaveLength(2)
  expectUnderCars(images[0])
  expectOverCars(images[1])
  expect(add.image.mock.calls[0]?.[2]).toEqual(add.image.mock.calls[1]?.[2])
  expect(add.image.mock.calls[0]?.[3]).not.toEqual(add.image.mock.calls[1]?.[3])
  renderer.cullChunks(() => false)
  expect(images.every(image => !image.visible)).toBe(true)
  for (const [x, check] of [[900, expectUnderCars], [1600, expectOverCars]] as const) {
    camera.scrollX = x - 100
    renderer.updateWindow(windowForCamera())
    const visible = images.filter(image => image.visible)
    expect(visible).toHaveLength(1)
    check(visible[0])
  }
  expect(textures.create).toHaveBeenCalledTimes(3)
  expect(images).toHaveLength(2)
  renderer.destroy()
  expect(images.every(image => image.destroy.mock.calls.length === 1)).toBe(true)
  expect(textures.remove).toHaveBeenCalledTimes(3)
})

it('keeps toy buildings above cars while the bedroom floor stays underneath', () => {
  const { renderer, images, textures, windowForCamera } = rendererFixture()
  const tower: ZoneItem = { ...fern, kind: 'kids-bricks', feature: 'brick-tower', size: 120 }
  const paint = vi.fn()
  const scenes = () => new Map([['0:0', { bounds: { left: 0, top: 0, right: 256, bottom: 256 }, signature: 'floor', paint }]])
  Array.from(renderer.prepare([tower], true, true, undefined, scenes))
  renderer.updateWindow(windowForCamera())
  expect(paint).toHaveBeenCalledOnce()
  expect(textures.create).toHaveBeenCalledOnce()
  expectUnderCars(images[0])
  expectOverCars(images[1])
  renderer.destroy()
})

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

it('retains finer Desert lettering without expanding the tile budget or changing other environments', () => {
  const items = dispersedTrees(240)
  const hotels = items.map(item => ({ ...item, kind: 'desert-strip', feature: 'casino' } as const))
  const chunks = planZoneChunks(hotels)
  const divisor = chooseZoneChunkDivisor(chunks)
  expect(chooseZoneChunkDivisor(planZoneChunks(items))).toBe(2)
  expect(divisor).toBe(8 / 7)
  const bytes = [...chunks.values()].reduce((sum, chunk) => sum + zoneChunkTextureBytes(chunk, divisor), 0)
  expect(bytes).toBeLessThanOrEqual(CHUNK_TEXTURE_BUDGET)
})

it('includes the far lip of an outpost driveway even across a tile line', () => {
  const station: ZoneItem = { ...fern, x: 128, y: 166, kind: 'desert-route', feature: 'roadhouse', size: 100, curbAccess: 94 }
  expect(planZoneChunks([station]).get('0:1')?.bounds.bottom).toBeGreaterThanOrEqual(260)
  expect(planZoneChunks([{ ...station, curbAccess: 71 }]).has('0:1')).toBe(false)
})

it('reduces texture resolution for dispersed legacy-cap scenery', () => {
  const chunks = planZoneChunks(dispersedTrees(LEGACY_ZONE_CELLS))
  const divisor = chooseZoneChunkDivisor(chunks)
  expect(chunks.size).toBe(LEGACY_ZONE_CELLS)
  expect(divisor).toBeGreaterThan(0.5)
  let bytes = 0
  for (const chunk of chunks.values()) {
    const { left, top, right, bottom } = zoneChunkTextureBounds(chunk.bounds, divisor)
    bytes += (Math.round((right - left) / divisor) + 2) * (Math.round((bottom - top) / divisor) + 2) * 4
  }
  expect(bytes).toBeLessThanOrEqual(22 * 1024 * 1024)
})

it('rebuilds only edited static chunks and removes all textures and images on release', () => {
  const { renderer, render, textures, images, camera } = rendererFixture()
  camera.width = 1200
  const far = { ...fern, x: 900 }
  const items = [fern, far]
  render(items, false, false)
  expect(textures.create).toHaveBeenCalledTimes(2)
  render(items, false, false)
  expect(textures.create).toHaveBeenCalledTimes(2)
  render([{ ...fern, x: 130 }, far], false, false)
  expect(textures.create).toHaveBeenCalledTimes(3)
  expect(textures.remove).toHaveBeenCalledTimes(1)
  expect(images[1]?.destroy).not.toHaveBeenCalled()
  renderer.destroy()
  expect(textures.remove).toHaveBeenCalledTimes(3)
  expect(images.every(image => image.destroy.mock.calls.length === 1)).toBe(true)
})

it('rebuilds committed editor scenery after its textures are released for Drive', () => {
  const { scene, textures, images, view } = rendererFixture()
  const sceneryZones = Array.from({ length: 16 }, (_, index) => ({
    x: index % 4, y: Math.floor(index / 4), kind: 'forest' as const, density: 100, seed: 73,
  }))
  const editor = createEditorState([], [], undefined, undefined, { sceneryZones })
  const snapshot = { editor, currentTrack: null }
  const geometry = vi.fn(() => buildTrackGeometry(editor))
  const layer = new EditorZoneLayer(scene as unknown as Phaser.Scene, geometry)
  layer.render(snapshot, view())
  const initial = images.slice()
  expect(initial.length).toBeGreaterThan(0)

  layer.render({ ...snapshot, editor: { ...editor } }, view())
  expect(geometry).toHaveBeenCalledOnce()
  expect(images).toHaveLength(initial.length)

  layer.destroy()
  expect(textures.remove).toHaveBeenCalledTimes(initial.length)
  expect(initial.every(image => image.destroy.mock.calls.length === 1)).toBe(true)

  layer.render(snapshot, view())
  expect(geometry).toHaveBeenCalledTimes(2)
  expect(images).toHaveLength(initial.length * 2)
  expect(images.slice(initial.length).every(image => image.visible)).toBe(true)
})

it('draws shared poses directly to the atlas and skips updates offscreen without further drawing or uploads', () => {
  const { renderer, render, textures, images, camera, windowForCamera } = rendererFixture()
  const far = { ...crowd, x: 900, phase: 0.5 }
  render([crowd, far], false, true)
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
  expect(images).toHaveLength(1)
  camera.scrollX = far.x - 100
  renderer.updateWindow(windowForCamera())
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

it('shares one Desert relief atlas across all raised feature types', () => {
  const features = Object.keys(DESERT_FEATURES).filter(isDesertFeature)
  const items = features.map((feature, index): ZoneItem => ({
    ...fern, x: 128 + index * 256, y: 128, size: 90, kind: 'desert-route', feature, variant: index % DESERT_FEATURES[feature].count,
  }))
  const { renderer, render, add, textures, camera } = rendererFixture()
  camera.width = 3000
  render(items, true, true)

  expect(add.mesh2d).toHaveBeenCalledTimes(items.length)
  for (const mesh of add.mesh2d.mock.results) expectOverCars(mesh.value)
  for (const item of items) expect(createReliefBase).toHaveBeenCalledWith(item, true)
  const reliefKey = textures.create.mock.calls.find(([key]) => key.endsWith(':landmarks'))?.[0]
  expect(reliefKey).toBeDefined()
  expect(add.mesh2d.mock.calls.every(([, , key]) => key === reliefKey)).toBe(true)
  const reliefTexture = textures.create.mock.results.find((_result, index) => textures.create.mock.calls[index]?.[0] === reliefKey)?.value
  expect(reliefTexture?.add).toHaveBeenCalledWith('__BASE', 0, 0, 0, 256, 256)
  renderer.destroy()
})

it('updates a palm relief quad at 4 FPS by mutating its local mesh vertices', () => {
  const palm: ZoneItem = { ...fern, kind: 'desert-oasis', feature: 'palm', size: 90 }
  const { renderer, render, add } = rendererFixture()
  render([palm], false, true)
  expect(add.mesh2d).toHaveBeenCalledOnce()
  const mesh = add.mesh2d.mock.results[0]?.value
  expect(mesh?.vertices).toHaveLength(16)
  const vertices = mesh?.vertices
  const before = vertices?.slice()

  renderer.update(249)
  expect(vertices).toEqual(before)
  renderer.update(250)
  expect(mesh?.vertices).toBe(vertices)
  expect(vertices).not.toEqual(before)
  expect(add.mesh2d).toHaveBeenCalledOnce()
  renderer.destroy()
})

it('binds and releases Desert relief meshes as the camera enters and leaves', () => {
  const palm: ZoneItem = { ...fern, x: 900, kind: 'desert-oasis', feature: 'palm', size: 90 }
  const { renderer, render, add, camera, windowForCamera } = rendererFixture()
  render([palm], false, true)
  expect(add.mesh2d).not.toHaveBeenCalled()

  camera.scrollX = 800
  renderer.updateWindow(windowForCamera())
  expect(add.mesh2d).toHaveBeenCalledOnce()
  const mesh = add.mesh2d.mock.results[0]?.value
  camera.scrollX = 0
  renderer.updateWindow(windowForCamera())
  expect(mesh?.destroy).toHaveBeenCalledOnce()
  renderer.destroy()
  expect(mesh?.destroy).toHaveBeenCalledOnce()
})

it('keeps dock cranes static when motion is disabled and switches to shared crane motion when enabled', () => {
  const { renderer, render, textures, images, add, camera, windowForCamera } = rendererFixture()
  const crane: ZoneItem = { ...fern, x: 110, y: 100, size: 100, kind: 'city-industrial', feature: 'freight-block', variant: 0, crane: true }
  const secondCrane = { ...crane, x: 150, phase: 0.25 }

  render([crane], false, false)
  expect(drawCraneStamp).toHaveBeenCalledExactlyOnceWith(expect.anything(), crane, false, false)
  expect(textures.create.mock.calls.some(([key]) => key.endsWith(':crane'))).toBe(false)
  renderer.update(2400)
  expect(images.every(image => image.setPosition.mock.calls.length === 0)).toBe(true)

  drawCraneStamp.mockClear()
  render([crane, secondCrane], false, true)
  expect(drawCraneStamp).toHaveBeenCalledWith(expect.anything(), crane, false, true)
  expect(drawCraneStamp).toHaveBeenCalledWith(expect.anything(), secondCrane, false, true)
  const craneTextures = textures.create.mock.calls.filter(([key]) => key.endsWith(':crane'))
  expect(craneTextures).toHaveLength(1)
  const frames = add.image.mock.calls.map(([, , , frame]) => frame)
  const cargo = images[frames.indexOf('cargo')]
  const beam = images[frames.indexOf('beam')]
  const spreader = images[frames.indexOf('open')]
  if (!cargo || !beam || !spreader) throw new Error('Missing dock crane parts')
  renderer.update(0)
  expectUnderCars(images[frames.indexOf('shadow')])
  expectOverCars(beam)
  expectOverCars(cargo)
  const firstPosition = cargo.x
  renderer.update(2400)
  expect(cargo.x).toBeGreaterThan(firstPosition)
  expect(spreader.setFrame).toHaveBeenLastCalledWith('closed', false, false)
  expect([spreader.x, spreader.y]).toEqual([cargo.x, cargo.y])

  const beamX = beam.x
  camera.scrollX += 25
  renderer.updateWindow(windowForCamera())
  renderer.update(2400)
  expect(beam.x).toBeLessThan(beamX)
  renderer.update(0)
  expect(cargo.x).toBe(firstPosition)
  expect(spreader.setFrame).toHaveBeenLastCalledWith('open', false, false)
  expect(spreader.y).toBeLessThan(cargo.y)

  const positionCalls = beam.setPosition.mock.calls.length
  renderer.cullChunks(() => false)
  renderer.update(2800)
  expect(beam.visible).toBe(false)
  expect(beam.setPosition).toHaveBeenCalledTimes(positionCalls)
  camera.scrollX = 10_000
  renderer.updateWindow(windowForCamera())
  renderer.update(3000)
  expect(beam.setPosition).toHaveBeenCalledTimes(positionCalls)

  drawCraneStamp.mockClear()
  render([crane, secondCrane], false, false)
  expect(drawCraneStamp).toHaveBeenCalledWith(expect.anything(), crane, false, false)
  expect(textures.remove).toHaveBeenCalledWith(craneTextures[0]?.[0])
  renderer.destroy()
  expect(textures.remove).toHaveBeenCalledTimes(textures.create.mock.calls.length)
  expect(images.every(image => image.destroy.mock.calls.length === 1)).toBe(true)
})

it('projects animated Cityscape relief layers with the camera and releases their shared texture', () => {
  const { renderer, render, textures, images, add, camera, windowForCamera } = rendererFixture()
  const cityItems: ZoneItem[] = [
    { ...fern, x: 35, y: 128, size: 116, kind: 'city-old-town', feature: 'old-town-block' },
    { ...fern, x: 75, y: 128, size: 116, kind: 'city-industrial', feature: 'freight-block', crane: true },
    { ...fern, x: 115, y: 128, size: 116, kind: 'city-industrial', feature: 'city-marina' },
    { ...fern, x: 155, y: 128, size: 50, kind: 'city-park', feature: 'city-bench' },
    { ...fern, x: 195, y: 128, size: 48, kind: 'spectators', feature: 'city-festival' },
  ]

  render(cityItems, false, true)
  renderer.update(0)
  const reliefKeys = textures.create.mock.calls.map(([key]) => key).filter(key => key.endsWith(':relief'))
  expect(reliefKeys).toHaveLength(1)
  const layers = images.filter((_, index) => add.image.mock.calls[index]?.[2] === reliefKeys[0])
  expect(layers).toHaveLength(cityItems.length)
  expectOverCars(layers[0])
  expectOverCars(layers[1])
  expectOverCars(layers[4])
  for (const item of cityItems) expect(createCityBase).toHaveBeenCalledWith(item, false)
  expect(paintCityLayer).toHaveBeenCalledTimes(cityItems.length)
  expect(createDistrictBody).toHaveBeenCalledWith('old-town-block', cityItems[0], false, true)
  expect(createDistrictBody).toHaveBeenCalledWith('freight-block', cityItems[1], false, true)
  const roofs = images.filter((_, index) => add.image.mock.calls[index]?.[3] === 'overhead')
  expect(roofs.length).toBeGreaterThan(0)
  for (const roof of roofs) expectOverCars(roof)

  const initial = layers.map(image => image.x)
  camera.scrollX += 24
  renderer.update(0)
  for (const [index, image] of layers.entries()) {
    const shift = (initial[index] ?? NaN) - image.x
    expect(shift).toBeGreaterThan(0)
    expect(shift).toBeLessThan(24)
  }
  renderer.cullChunks(() => false)
  const calls = () => layers.map(image => image.setPosition.mock.calls.length)
  const before = calls()
  camera.scrollX -= 24
  renderer.update(0)
  expect(calls()).toEqual(before)
  renderer.cullChunks(() => true)
  renderer.update(0)
  expect(layers.map(image => image.x)).toEqual(initial)
  renderer.updateWindow({ left: 900, right: 1100, top: 0, bottom: 200 })
  expect(layers.every(image => image.destroy.mock.calls.length === 1)).toBe(true)
  renderer.updateWindow(windowForCamera())
  expect(paintCityLayer).toHaveBeenCalledTimes(cityItems.length)
  renderer.destroy()
  expect(textures.remove).toHaveBeenCalledWith(reliefKeys[0])
})

it('shares paint by appearance, retains house finishes and skips stationary camera work', () => {
  const { renderer, render, add, images, setTrim } = rendererFixture()
  const house: ZoneItem = { ...fern, kind: 'city-old-town', feature: 'old-town-block', size: 118, variant: 3 }
  const freight: ZoneItem = { ...house, kind: 'city-industrial', feature: 'freight-block' }
  const pair = (item: ZoneItem) => [item, { ...item, finish: 2, angle: 1.2 }]
  render([...pair(house), ...pair(freight)], true, true)
  renderer.update(0)
  const layers = images.filter((_, index) => add.image.mock.calls[index]?.[2].endsWith(':relief'))
  expect(layers).toHaveLength(4)
  expect(paintCityLayer).toHaveBeenCalledTimes(3)
  // Two house finishes and one shared freight top keep the original pivot.
  expect(setTrim).toHaveBeenCalledTimes(3)
  expect(setTrim).toHaveBeenCalledWith(124, 124, 20, 20, 84, 84)
  renderer.update(500)
  for (const layer of layers) expect(layer.setPosition).toHaveBeenCalledTimes(1)
  renderer.destroy()
})

it('keeps Cityscape relief out of Canvas motion and isolates Park trees from other trees and crowds', () => {
  const staticRenderer = rendererFixture()
  const staticBlock: ZoneItem = { ...fern, kind: 'city-old-town', feature: 'old-town-block' }
  staticRenderer.render([staticBlock], false, false)
  expect(staticRenderer.textures.create.mock.calls.some(([key]) => key.endsWith(':relief'))).toBe(false)
  staticRenderer.renderer.destroy()
  expect(createCityBase).toHaveBeenCalledExactlyOnceWith(staticBlock, false)
  createCityBase.mockClear()

  const canvas = rendererFixture(true)
  const parkTree: ZoneItem = { ...fern, x: 100, y: 128, kind: 'city-park', feature: 'tree', size: 96 }
  const forestTree: ZoneItem = { ...parkTree, x: 140, kind: 'forest' }
  const fans: ZoneItem = { ...crowd, x: 180, y: 128 }
  canvas.render([parkTree, forestTree, fans], false, true)
  expect(canvas.textures.create.mock.calls.some(([key]) => key.endsWith(':relief'))).toBe(false)
  expect(canvas.add.image.mock.calls.some(([, , key]) => key.endsWith(':relief'))).toBe(false)
  expect(createCityBase).not.toHaveBeenCalled()
  expect(createReliefBase).not.toHaveBeenCalled()
  expect(createStamp).toHaveBeenCalledWith(expect.objectContaining({ kind: 'city-park', feature: 'tree' }), false, 0)
  expect(createStamp).toHaveBeenCalledWith(expect.objectContaining({ kind: 'forest', feature: 'tree' }), false, 0)
  expect(drawArt).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ feature: 'crowd' }), expect.anything(), false)
  canvas.renderer.destroy()
  const web = rendererFixture()
  web.render([forestTree, fans], false, true)
  expect(web.add.mesh2d).not.toHaveBeenCalled()
  expect(web.textures.create.mock.calls.some(([key]) => key.endsWith(':relief'))).toBe(false)
  web.renderer.destroy()
})

it('projects Meadow habitat layers from one shared atlas and releases them with their chunks', () => {
  const meadow = rendererFixture(false, 'grass')
  const meadowItems: ZoneItem[] = [
    { ...fern, x: 35, size: 96, kind: 'forest', feature: 'tree' },
    { ...fern, x: 75, size: 96, kind: 'dark-forest', feature: 'pine' },
    { ...fern, x: 115, size: 72, kind: 'rocky', feature: 'outcrop' },
    { ...fern, x: 155, size: 44, kind: 'wetlands', feature: 'reeds' },
    { ...fern, x: 195, size: 34, kind: 'wetlands', feature: 'lilies' },
    { ...fern, x: 235, size: 144, kind: 'pasture', feature: 'farmstead' },
    { ...fern, x: 275, size: 32, kind: 'pasture', feature: 'cow' },
    { ...fern, x: 315, size: 64, kind: 'orchard', feature: 'fruit-tree' },
    { ...fern, x: 355, size: 116, kind: 'small-town', feature: 'cottage' },
    { ...fern, x: 395, size: 116, kind: 'small-town', feature: 'market' },
    { ...crowd, x: 435, kind: 'spectators' },
  ]

  meadow.camera.width = 512
  meadow.render(meadowItems, false, true)
  meadow.renderer.update(180)
  const meadowKeys = meadow.textures.create.mock.calls.map(([key]) => key).filter(key => key.endsWith(':meadow'))
  expect(meadowKeys).toHaveLength(1)
  expect(meadow.textures.create).toHaveBeenCalledWith(meadowKeys[0], { width: 256, height: 256 })
  expect(meadow.add.mesh2d).toHaveBeenCalledTimes(meadowItems.length)
  for (const item of meadowItems) expect(createMeadowBase).toHaveBeenCalledWith(item, false)
  expect(meadow.textures.create.mock.calls.some(([key]) => key.endsWith(':motion'))).toBe(false)
  expect(meadow.add.image.mock.calls.some(([, , key]) => key.endsWith(':motion'))).toBe(false)

  const meshes = meadow.add.mesh2d.mock.results.map(({ value }) => value)
  expect(meshes.every(mesh => mesh.visible)).toBe(true)
  meadow.renderer.cullChunks(() => false)
  expect(meshes.every(mesh => !mesh.visible)).toBe(true)
  meadow.renderer.cullChunks(() => true)
  expect(meshes.every(mesh => mesh.visible)).toBe(true)
  meadow.renderer.destroy()
  expect(meadow.textures.remove).toHaveBeenCalledWith(meadowKeys[0])
  expect(meshes.every(mesh => mesh.destroy.mock.calls.length === 1)).toBe(true)
})

it('keeps Meadow on the static path for Canvas and still rendering', () => {
  const item: ZoneItem = { ...fern, kind: 'wetlands', feature: 'reeds', size: 44 }
  const canvas = rendererFixture(true, 'grass')
  canvas.render([item], false, true)
  expect(canvas.add.mesh2d).not.toHaveBeenCalled()
  expect(canvas.textures.create.mock.calls.some(([key]) => key.endsWith(':meadow'))).toBe(false)
  expect(createMeadowBase).not.toHaveBeenCalled()
  expect(createStamp).toHaveBeenCalledWith(item, false, 0)
  canvas.renderer.destroy()

  createStamp.mockClear()
  const still = rendererFixture(false, 'grass')
  still.render([item], true, false)
  expect(still.add.mesh2d).not.toHaveBeenCalled()
  expect(still.textures.create.mock.calls.some(([key]) => key.endsWith(':meadow'))).toBe(false)
  expect(createMeadowBase).not.toHaveBeenCalled()
  expect(createStamp).toHaveBeenCalledWith(item, true, 0)
  still.renderer.destroy()
})

const fort: ZoneItem = { ...fern, kind: 'kids-cozy', feature: 'blanket-fort', size: 96 }
const express: RoomAction = { action: 'express', x: 380, y: 128, length: 420, angle: 0, phase: 0 }

function roomBoard() {
  const paint = vi.fn()
  const actions = vi.fn(() => [express])
  const tile = { bounds: { left: 0, top: 0, right: 256, bottom: 256 }, signature: 'room', paint }
  const scenes = Object.assign(() => new Map([['0:0', tile]]), { actions })
  return { scenes, paint, actions }
}

it('packs adjacent full Kids’ Room race tiles into one guttered atlas and rebakes it for night', () => {
  const { renderer, textures, add, camera } = rendererFixture(false, 'kids-room')
  const tiles = Array.from({ length: 4 }, (_, index) => {
    const x = index * 256
    return [`${index}:0`, {
      bounds: { left: x, top: 0, right: x + 256, bottom: 256 }, signature: `room-${index}`, paint: vi.fn(),
    }] as const
  })
  const actions = vi.fn(() => [])
  const scenes = Object.assign(() => new Map(tiles), { actions })
  const coverage = {
    distanceByTile: new Map(tiles.map(([key], index) => [key, index])),
    placementWindow: { left: 0, top: 0, right: 1024, bottom: 256 },
  }

  Array.from(renderer.prepare([], false, true, coverage, scenes))
  expect(textures.create).toHaveBeenCalledOnce()
  const first = textures.create.mock.calls[0]
  if (!first) throw new Error('Missing room page')
  const [key, canvas] = first
  expect(canvas).toMatchObject({ width: 260, height: 260 })
  expect(canvas.width * canvas.height).toBe(4 * 130 * 130)
  const texture = textures.create.mock.results[0]
  if (texture?.type !== 'return') throw new Error('Missing registered room texture')
  const frames = texture.value.add.mock.calls
  expect(frames).toHaveLength(4)
  expect(new Set(frames.map(([name]) => name)).size).toBe(4)
  expect(frames.map(([, , x, y, width, height]) => [x, y, width, height])).toEqual([
    [1, 1, 128, 128], [131, 1, 128, 128], [1, 131, 128, 128], [131, 131, 128, 128],
  ])

  renderer.updateWindow({ left: 0, top: 0, right: 200, bottom: 100 })
  camera.scrollX = 256
  renderer.updateWindow({ left: 256, top: 0, right: 456, bottom: 100 })
  expect(textures.create).toHaveBeenCalledOnce()
  expect(add.image).toHaveBeenCalledExactlyOnceWith(128, 128, key, '0:0')
  expect(add.image.mock.results[0]?.value.setTexture).toHaveBeenCalledWith(key, '1:0')

  Array.from(renderer.prepare([], true, true, coverage, scenes))
  expect(textures.create).toHaveBeenCalledTimes(2)
  expect(textures.remove).toHaveBeenCalledTimes(1)
  for (const [, tile] of tiles) {
    expect(tile.paint).toHaveBeenNthCalledWith(1, expect.anything(), false, true)
    expect(tile.paint).toHaveBeenNthCalledWith(2, expect.anything(), true, true)
  }
  renderer.updateWindow({ left: 256, top: 0, right: 456, bottom: 100 })
  expect(textures.create).toHaveBeenCalledTimes(2)
  renderer.destroy()
  expect(textures.remove).toHaveBeenCalledTimes(2)
})

it('culls and disposes both sides of a transparent road without new textures', () => {
  const { renderer, textures, images } = rendererFixture(false, 'kids-room')
  const { scenes } = roomBoard()
  scenes.actions.mockReturnValue([])
  tilePixels.mockImplementationOnce((width, height) => {
    const pixels = new Uint8ClampedArray(width * height * 4)
    for (let y = 10; y < height - 10; y++) {
      pixels.fill(255, width * y * 4, (width * y + 32) * 4)
      pixels.fill(255, (width * y + 98) * 4, width * (y + 1) * 4)
    }
    return pixels
  })
  const window = { left: 0, top: 0, right: 256, bottom: 256 }
  Array.from(renderer.prepare([], false, true, { distanceByTile: new Map([['0:0', 0]]), placementWindow: window }, scenes))
  renderer.updateWindow(window)
  expect(textures.create).toHaveBeenCalledOnce()
  const [near, far] = images
  expect(near?.setDisplaySize).toHaveBeenCalledWith(64, 256)
  expect(far?.setDisplaySize).toHaveBeenCalledWith(64, 256)
  renderer.cullChunks(bounds => bounds.left > 100)
  expect(near?.visible).toBe(false)
  expect(far?.visible).toBe(true)
  renderer.destroy()
  expect(near?.destroy).toHaveBeenCalledOnce()
  expect(far?.destroy).toHaveBeenCalledOnce()
  expect(textures.remove).toHaveBeenCalledOnce()
})

it('keeps partial, Canvas, and editor Kids’ Room tiles on the per-tile texture path', () => {
  const makeScenes = (bounds: readonly { left: number; top: number; right: number; bottom: number }[]) => {
    const tiles = bounds.map((tileBounds, index) => [
      `${index}:0`, { bounds: tileBounds, signature: `room-${index}`, paint: vi.fn() },
    ] as const)
    return Object.assign(() => new Map(tiles), { actions: vi.fn(() => []) })
  }
  const fullBounds = Array.from({ length: 4 }, (_, index) => ({
    left: index * 256, top: 0, right: (index + 1) * 256, bottom: 256,
  }))

  const partialScenes = makeScenes([{ left: 0, top: 0, right: 256, bottom: 256 }, { left: 256, top: 0, right: 384, bottom: 256 }])
  const partial = rendererFixture(false, 'kids-room')
  Array.from(partial.renderer.prepare([], false, true, undefined, partialScenes))
  expect(partial.textures.create).toHaveBeenCalledTimes(2)
  expect(partial.textures.create.mock.calls.map(([, canvas]) => [canvas.width, canvas.height])).toEqual([
    [514, 514], [258, 514],
  ])
  partial.renderer.destroy()

  const canvas = rendererFixture(true, 'kids-room')
  Array.from(canvas.renderer.prepare([], false, true, undefined, makeScenes(fullBounds)))
  expect(canvas.textures.create).toHaveBeenCalledTimes(4)
  expect(canvas.textures.create.mock.calls.every(([, textureCanvas]) => textureCanvas.width === 514 && textureCanvas.height === 514)).toBe(true)
  canvas.renderer.destroy()

  const editor = rendererFixture(false, 'kids-room')
  editor.renderer.renderPlacement({
    itemsIn: vi.fn(() => []), scenes: makeScenes(fullBounds),
  }, false, { left: 0, top: 0, right: 1024, bottom: 256 })
  expect(editor.textures.create).toHaveBeenCalledTimes(4)
  expect(editor.textures.create.mock.calls.every(([, textureCanvas]) => textureCanvas.width === 514 && textureCanvas.height === 514)).toBe(true)
  editor.renderer.destroy()
})

it('binds and culls Kids’ Room landmarks and a train that can enter view from another tile', () => {
  const { renderer, add, camera, view, windowForCamera, textures } = rendererFixture(false, 'kids-room')
  const far = { ...fort, x: 1152 }
  const { scenes, paint } = roomBoard()
  Array.from(renderer.prepare([fort, far], true, true, undefined, scenes))
  expect(paint).toHaveBeenCalledExactlyOnceWith(expect.anything(), true, true)
  expect(createRoomBase).toHaveBeenCalledWith(fort, true)
  expect(createRoomBase).toHaveBeenCalledWith(far, true)
  expect(createStamp).not.toHaveBeenCalled()
  const roomKeys = textures.create.mock.calls.map(([key]) => key).filter(key => key.endsWith(':room'))
  const [key] = roomKeys
  expect(roomKeys).toHaveLength(1)
  expect(add.mesh2d).not.toHaveBeenCalled()

  renderer.updateWindow(windowForCamera())
  expect(add.mesh2d.mock.calls.map(([x, y, sheet]) => [x, y, sheet]))
    .toEqual([[fort.x, fort.y, key], [express.x, express.y, key]])
  const [landmark, train] = add.mesh2d.mock.results.map(({ value }) => value)
  const trainVertices = add.mesh2d.mock.calls[1]?.[3]
  if (!landmark || !train || !trainVertices) throw new Error('Missing Kids’ Room meshes')
  expectOverCars(landmark)
  expectUnderCars(train)
  expect(renderer.covers(fort)).toBe(true)
  expect(renderer.covers(express)).toBe(false)
  const entrance = [...trainVertices]

  renderer.cullChunks(() => false)
  expect([landmark.visible, train.visible]).toEqual([false, false])
  renderer.update(650)
  expect(trainVertices).toEqual(entrance)
  renderer.cullChunks(raceBoundsVisibility(view()))
  expect([landmark.visible, train.visible]).toEqual([true, true])
  renderer.update(650)
  expect(trainVertices).not.toEqual(entrance)
  const uploads = textures.create.mock.calls.length

  camera.scrollX = far.x - camera.width / 2
  renderer.updateWindow(windowForCamera())
  expect(landmark.destroy).toHaveBeenCalledOnce()
  expect(train.destroy).toHaveBeenCalledOnce()
  expect(add.mesh2d).toHaveBeenLastCalledWith(far.x, far.y, key, expect.any(Array), expect.any(Array))
  expect(textures.create).toHaveBeenCalledTimes(uploads)
  expect(textures.remove).not.toHaveBeenCalled()

  renderer.destroy()
  expect(textures.remove.mock.calls.filter(([removed]) => removed === key)).toHaveLength(1)
  expect(add.mesh2d.mock.results.every(({ value }) => value.destroy.mock.calls.length === 1)).toBe(true)
})

it.each([
  ['static WebGL', false, false],
  ['Canvas', true, true],
] as const)('uses complete Kids’ Room stamps and board art in %s', (_label, canvas, animate) => {
  const { renderer, add, textures, windowForCamera } = rendererFixture(canvas, 'kids-room')
  const { scenes, paint, actions } = roomBoard()
  Array.from(renderer.prepare([fort], true, animate, undefined, scenes))
  renderer.updateWindow(windowForCamera())
  renderer.update(650)

  expect(createStamp).toHaveBeenCalledExactlyOnceWith(fort, true, 0)
  expect(paint).toHaveBeenCalledExactlyOnceWith(expect.anything(), true, false)
  expect(actions).not.toHaveBeenCalled()
  expect(createRoomBase).not.toHaveBeenCalled()
  expect(textures.create.mock.calls.some(([key]) => key.endsWith(':room'))).toBe(false)
  expect(add.mesh2d).not.toHaveBeenCalled()
  renderer.destroy()
})

it('projects a single full Park crown above its base and keeps the fan animation separate', () => {
  const city = rendererFixture(false, 'cityscape')
  const tree: ZoneItem = { ...fern, kind: 'city-park', feature: 'tree', size: 96 }
  const fans: ZoneItem = { ...crowd, kind: 'spectators' }
  city.render([tree, fans], false, true)

  expect(city.textures.create.mock.calls.some(([key]) => key.endsWith(':meadow'))).toBe(false)
  expect(city.add.mesh2d).toHaveBeenCalledOnce()
  expect(city.add.mesh2d.mock.calls[0]?.[2]).toMatch(/:landmarks$/)
  expect(createMeadowBase).not.toHaveBeenCalled()
  expect(createReliefBase).toHaveBeenCalledWith(tree, false)
  expect(createStamp).not.toHaveBeenCalledWith(tree, false, 0)
  expect(city.textures.create.mock.calls.some(([key]) => key.endsWith(':relief'))).toBe(false)
  expect(drawArt).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ feature: 'crowd' }), expect.anything(), false)
  city.renderer.destroy()
})

it('rotates textured city blocks in the compositor while sharing their stamp', () => {
  const { renderer, render } = rendererFixture()
  const block: ZoneItem = { ...fern, kind: 'city-old-town', feature: 'old-town-block', variant: 3, angle: Math.PI / 2 }
  render([block], false, false)
  expect(createCityBase).toHaveBeenCalledExactlyOnceWith(block, false)
  expect(createDistrictBody).toHaveBeenCalledExactlyOnceWith(block.feature, block, false, false)
  expect(canvasContext.translate).toHaveBeenCalledWith(block.x, block.y)
  expect(canvasContext.rotate).toHaveBeenCalledWith(block.angle)
  renderer.destroy()
})

it('uses one shared tower atlas and camera-updated meshes for nearby downtown lots', () => {
  const { renderer, render, textures, add, camera } = rendererFixture()
  const first: ZoneItem = { ...fern, x: 48, y: 128, kind: 'city-downtown', feature: 'downtown-block', size: 120, variant: 2 }
  const second: ZoneItem = { ...first, x: 148, angle: Math.PI / 4, variant: 4 }
  const far: ZoneItem = { ...first, x: 10_000 }
  render([first, second, far], false, true)

  const towerTextures = textures.create.mock.calls.filter(([key]) => key.endsWith(':towers'))
  expect(towerTextures).toHaveLength(1)
  expectOverCars(add.mesh2d.mock.results[0]?.value)
  expect(add.mesh2d).toHaveBeenCalledTimes(2)
  for (const lot of [first, second, far]) expect(createTowerBase).toHaveBeenCalledWith(lot, false)
  expect(createStamp).not.toHaveBeenCalled()
  renderer.update(0)
  const vertexArrays = add.mesh2d.mock.calls.map(([, , , points]) => points)
  const beforeTurn = vertexArrays.map(points => [...points])
  camera.rotation = Math.PI / 2
  renderer.update(0)
  expect(vertexArrays).toEqual(beforeTurn)
  camera.scrollX += 28
  renderer.update(0)
  expect(vertexArrays).not.toEqual(beforeTurn)
  renderer.cullChunks(() => false)
  expect(add.mesh2d.mock.results.map(({ value }) => value.visible)).toEqual([false, false])
  renderer.updateWindow({ left: 9_900, right: 10_100, top: 0, bottom: 256 })
  expect(add.mesh2d.mock.results.map(({ value }) => value.destroy.mock.calls.length)).toEqual([1, 1, 0])
  expect(textures.create.mock.calls.filter(([key]) => key.endsWith(':towers'))).toHaveLength(1)
  renderer.destroy()
  expect(add.mesh2d.mock.results.map(({ value }) => value.destroy.mock.calls.length)).toEqual([1, 1, 1])
  expect(textures.remove).toHaveBeenCalledWith(towerTextures[0]?.[0])
})

it.each([
  ['static or reduced-motion race', false, false],
  ['Canvas renderer', true, true],
] as const)('does not create tower meshes for a %s', (_label, canvas, animate) => {
  const { renderer, render, add, textures } = rendererFixture(canvas)
  const tower: ZoneItem = { ...fern, kind: 'city-downtown', feature: 'downtown-block', size: 120 }
  render([tower], false, animate)
  expect(add.mesh2d).not.toHaveBeenCalled()
  expect(createTowerBase).toHaveBeenCalledWith(tower, false)
  expect(createDistrictBody).toHaveBeenCalledWith(tower.feature, tower, false, false)
  expect(textures.create.mock.calls.some(([key]) => key.endsWith(':towers'))).toBe(false)
  renderer.destroy()
})

it('keeps runtime-oriented art at its fixed heading when animation is disabled', () => {
  const { renderer, render, textures, images } = rendererFixture()
  render([crowd], true, false)
  expect(createStamp).toHaveBeenCalledWith(crowd, true, 0)
  expect(canvasContext.rotate).toHaveBeenCalledWith(crowd.angle)
  renderer.update(800)
  expect(textures.create).toHaveBeenCalledTimes(1)
  expect(images[0]?.setFrame).not.toHaveBeenCalled()
})

it('keeps wetlands static and wraps each spectator variant after four 180 ms poses', () => {
  const { renderer, render, textures, images } = rendererFixture()
  const lilies = { ...fern, kind: 'wetlands', feature: 'lilies' } as const
  const fans = [0, 1, 2, 3].map(variant => ({ ...crowd, variant }))
  render([lilies, ...fans], false, true)
  const [pads, ...spectators] = images
  expect(spectators).toHaveLength(fans.length)
  expect(createStamp).toHaveBeenCalledExactlyOnceWith(lilies, false, 0)
  expect(textures.create).toHaveBeenCalledWith(expect.any(String), { width: 972, height: 486 })
  for (const { variant } of fans) {
    for (const frame of [0, 1, 2, 3]) {
      expect(drawArt).toHaveBeenCalledWith(expect.objectContaining(canvasContext), { feature: 'crowd', variant }, frame, false)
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

it('reuses a resident toy chunk when rotation brings it back into view inside the same window', () => {
  const { renderer, textures, images, camera, view } = rendererFixture()
  renderer.render([{ ...fern, kind: 'kids-laundry', feature: 'kids-sock', x: 190, y: 130, size: 24 }], true, false)
  renderer.updateWindow({ left: -100, top: -100, right: 300, bottom: 300 })
  const sprite = images[0]
  if (!sprite) throw new Error('Expected a resident toy chunk')
  renderer.cullChunks(raceBoundsVisibility(view()))
  expect(sprite.visible).toBe(true)
  camera.rotation = Math.PI / 2
  renderer.cullChunks(raceBoundsVisibility(view()))
  expect(sprite.visible).toBe(false)
  camera.rotation = 0
  renderer.cullChunks(raceBoundsVisibility(view()))
  expect(sprite.visible).toBe(true)
  expect(images).toHaveLength(1)
  expect(textures.create).toHaveBeenCalledOnce()
  expect(textures.remove).not.toHaveBeenCalled()
})

it('binds only nearby static chunks with no new uploads as a rotated race camera moves', () => {
  const { renderer, textures, images, camera, windowForCamera } = rendererFixture()
  renderer.render(dispersedTrees(LEGACY_ZONE_CELLS), false, false)
  expect(images).toHaveLength(0)
  expect(textures.create).toHaveBeenCalledTimes(LEGACY_ZONE_CELLS)
  camera.rotation = Math.PI / 3
  const window = windowForCamera()
  renderer.updateWindow(window)
  expect(images).toHaveLength(1)
  renderer.updateWindow(window)
  expect(images).toHaveLength(1)
  camera.scrollX = 500 * 512
  renderer.updateWindow(windowForCamera())
  expect(images[0]?.setPosition).toHaveBeenCalledWith(500 * 512 + 128, 128)
  expect(images).toHaveLength(1)
  expect(textures.create).toHaveBeenCalledTimes(LEGACY_ZONE_CELLS)
})

it('bakes only retained extreme-dispersal tiles and moves to off-road art without new uploads', () => {
  const { renderer, textures, images, camera, windowForCamera } = rendererFixture()
  const zones = Array.from({ length: LEGACY_ZONE_CELLS + 1 }, (_, i) => ({
    x: i * 16, y: 0, kind: 'forest' as const, density: 100, seed: 7,
  }))
  const path = buildRoadPath([
    { x: 0, y: 0, surface: 'street' },
    { x: 600, y: 0, surface: 'street' },
  ], { cellSize: 32, cells: [] }, undefined, 'point-to-point')
  const coverage = zoneRaceCoverage(path, zones)
  const excursion = { ...fern, y: 6 * 256 + 128 }
  renderer.render([fern, excursion, ...dispersedTrees(20_000).map(item => ({ ...item, x: item.x + 4096 }))], false, false, coverage)
  expect(textures.create).toHaveBeenCalledTimes(2)
  expect(textures.create).toHaveBeenCalledWith(expect.any(String), { width: 28, height: 28 })
  expect(textures.create).toHaveBeenCalledWith(expect.any(String), { width: 10, height: 10 })

  renderer.updateWindow(windowForCamera())
  camera.scrollY = excursion.y - 50
  renderer.updateWindow(windowForCamera())
  expect(images).toHaveLength(1)
  expect(images[0]?.setPosition).toHaveBeenCalledWith(excursion.x, excursion.y)
  expect(textures.create).toHaveBeenCalledTimes(2)
})

it('queries local editor placement and reuses the rendered chunks across intra-tile pans', () => {
  const { renderer, images, textures, windowForCamera } = rendererFixture()
  const source = { itemsIn: vi.fn(() => [fern]) }
  const window = windowForCamera()
  renderer.renderPlacement(source, false, window)
  renderer.renderPlacement(source, false, { ...window, right: window.right + 1 })
  expect(source.itemsIn).toHaveBeenCalledOnce()
  expect(textures.create).toHaveBeenCalledOnce()
  expect(images).toHaveLength(1)
})

it('releases an incomplete texture and can retry the same zone plan', () => {
  const { render, textures, images } = rendererFixture()
  textures.create.mockReturnValueOnce({ add: vi.fn(() => null) })
  const items = [fern]
  expect(() => render(items, false, false)).toThrow('Could not register scenery zone tile frame')
  expect(textures.remove).toHaveBeenCalledTimes(1)
  expect(images).toHaveLength(0)
  render(items, false, false)
  expect(textures.create).toHaveBeenCalledTimes(2)
  expect(images).toHaveLength(1)
})

it('includes maximum-sized downtown cutouts crossing a signed tile boundary', () => {
  const building: ZoneItem = { ...fern, x: -84, y: 128, size: MAX_ZONE_ITEM_SIZE, kind: 'city-downtown', feature: 'downtown-block' }
  const tile = { left: 0, top: 0, right: 256, bottom: 256 }
  expect(MAX_ZONE_ITEM_SIZE).toBeGreaterThan(108)
  expect(zoneStampBounds(building).right).toBeGreaterThan(tile.left)
  expect(zoneItemWindow(tile).left).toBeLessThan(building.x)
  expect(planZoneChunks([building], tile).get('0:0')?.items).toEqual([building])
})

it('reuses a density selection while panning and recomputes after repaint', () => {
  const left = { x: -1, y: 0, kind: 'city-industrial', density: 100, seed: 7 } as const
  const right = { ...left, x: 0 }
  const saved = [left, right]
  const active = zoneMaskSelection(saved, { x: -1, y: 0 })
  expect(active).toEqual(saved)
  expect(zoneMaskSelection(saved, { x: -1, y: 0 })).toBe(active)
  expect(zoneMaskSelection([left, { ...right, seed: 8 }], { x: -1, y: 0 })).toEqual([left])
})

const resort: ZoneItem = { ...fern, feature: 'casino', kind: 'desert-strip', size: 100 }

it('keeps a one-alpha shadow, a filter margin and the gutter at the original texel scale', () => {
  const { render, textures, add, images } = rendererFixture()
  tilePixels.mockImplementationOnce((width, height) => {
    const pixels = new Uint8ClampedArray(width * height * 4)
    pixels[(101 * width + 51) * 4 + 3] = 1
    pixels[((height / 2 + 120) * width + 90) * 4 + 3] = 255
    return pixels
  })
  render([resort], true, false)
  expect(textures.create).toHaveBeenCalledWith(expect.any(String), { width: 44, height: 48 })
  expect(add.image).toHaveBeenCalledWith(88, 108, expect.any(String), 'zone')
  expect(images[0]?.setDisplaySize).toHaveBeenCalledWith(21, 11)
  expect(tilePixels).toHaveBeenCalledOnce()
})

it('does not upload empty race tiles or read back editor and Meadow canvases', () => {
  const { render, textures, renderer, windowForCamera } = rendererFixture()
  tilePixels.mockImplementationOnce((width, height) => new Uint8ClampedArray(width * height * 4))
  render([resort], false, false)
  expect(textures.create).not.toHaveBeenCalled()
  renderer.renderPlacement({ itemsIn: () => [resort] }, false, windowForCamera())
  render([fern], false, false)
  expect(textures.create).toHaveBeenCalledTimes(2)
  expect(tilePixels).toHaveBeenCalledOnce()
})

it('anchors cropped chase lights to the rotated roof and preserves their original scale', () => {
  const { render, add, images, setTrim } = rendererFixture()
  render([{ ...resort, angle: Math.PI / 2 }], true, true)
  expect(add.image).toHaveBeenCalledWith(128, 128, expect.stringMatching(/:motion$/), 'casino:0:0')
  expect(images.at(-1)?.setDisplaySize).toHaveBeenCalledWith(108, 108)
  expect(setTrim).toHaveBeenCalledTimes(4)
  expect(setTrim).toHaveBeenCalledWith(160, 160, 6, 18, 148, 136)
})

it('bakes the whole Canvas resort and animates only its lights at night in the same atlas as fans', () => {
  const casino: ZoneItem = { ...crowd, kind: 'desert-strip', feature: 'casino', size: 96 }
  const { render, textures, renderer, images } = rendererFixture(true)
  render([casino, crowd], true, true)
  expect(createStamp).toHaveBeenCalledWith(casino, true, 0)
  expect(createStamp).not.toHaveBeenCalledWith(crowd, true, 0)
  const count = textures.create.mock.calls.length
  renderer.update(180)
  expect(images.some(image => image.setFrame.mock.calls.some(([key]) => key === 'casino:0:1'))).toBe(true)
  expect(images.some(image => image.setFrame.mock.calls.some(([key]) => key === 'crowd:0:1'))).toBe(true)
  expect(textures.create).toHaveBeenCalledTimes(count)
  renderer.destroy()
})

it.each([[false, true], [true, false]])('keeps a static Canvas casino with night=%s and motion=%s', (night, motion) => {
  const casino: ZoneItem = { ...crowd, kind: 'desert-strip', feature: 'casino', size: 96 }
  const { render, renderer, images } = rendererFixture(true)
  render([casino], night, motion)
  renderer.update(360)
  expect(createStamp).toHaveBeenCalledWith(casino, night, 0)
  expect(images.every(image => image.setFrame.mock.calls.length === 0)).toBe(true)
})

const outpost: ZoneItem = { ...fern, kind: 'desert-route', feature: 'roadhouse', size: 110 }

it('packs all outpost variants and shared fan poses into one compact night atlas', () => {
  const districts = [
    { feature: 'roadhouse', kind: 'desert-route' },
    { feature: 'frontier', kind: 'desert-ghost' },
    { feature: 'hangar', kind: 'desert-area' },
    { feature: 'paddock', kind: 'spectators' },
  ] as const
  const variants = districts.flatMap(district => Array.from(
    { length: DESERT_FEATURES[district.feature].count },
    (_, variant) => ({ ...outpost, ...district, variant }),
  ))
  const { render, textures, renderer, images } = rendererFixture(true)
  render([...variants, { ...outpost, phase: 0.5 }, crowd], true, true)

  expect(textures.create).toHaveBeenCalledTimes(2)
  expect(textures.create).toHaveBeenCalledWith(expect.stringMatching(/:motion$/), { width: 648, height: 506 })
  expect(outpostMotion).toHaveBeenCalledTimes(96)
  expect(drawArt).toHaveBeenCalledTimes(4)
  for (const item of variants) {
    expect(createStamp).toHaveBeenCalledWith(item, true, 0)
    for (const frame of [0, 1, 2, 3]) {
      expect(outpostMotion).toHaveBeenCalledWith(expect.objectContaining(canvasContext), item.feature, item.variant, frame)
    }
  }

  renderer.update(180)
  for (const key of ['roadhouse:0:1', 'frontier:0:1', 'hangar:0:1', 'paddock:0:1', 'crowd:0:1']) {
    expect(images.some(image => image.setFrame.mock.calls.some(([frame]) => frame === key))).toBe(true)
  }
  expect(outpostMotion).toHaveBeenCalledTimes(96)
  expect(textures.create).toHaveBeenCalledTimes(2)
  renderer.destroy()
})

it.each([[false, true], [true, false]])('keeps Canvas outposts static with night=%s and motion=%s', (night, motion) => {
  const { render, renderer, textures, images } = rendererFixture(true)
  render([outpost], night, motion)
  renderer.update(360)

  expect(createStamp).toHaveBeenCalledExactlyOnceWith(outpost, night, 0)
  expect(textures.create).toHaveBeenCalledOnce()
  expect(outpostMotion).not.toHaveBeenCalled()
  // One shared still texture with separate driveway and building frames.
  expect(images).toHaveLength(2)
  expectUnderCars(images[0])
  expectOverCars(images[1])
  expect(images.every(image => !image.setFrame.mock.calls.length)).toBe(true)
  renderer.destroy()
})

function stripFixture() {
  const { scene, textures, images } = rendererFixture()
  const sceneryZones = Array.from({ length: 32 * 16 }, (_, index) => ({
    x: index % 32 - 16, y: Math.floor(index / 32) - 8, kind: 'desert-strip' as const, density: 100, seed: 73,
  }))
  const track: Track = {
    ...createStarterTrack(asTrackId('strip'), 0),
    points: [{ x: -2048, y: 0, surface: 'street' }, { x: 2048, y: 0, surface: 'street' }],
    terrain: { cells: [], cellSize: 32 }, trees: [], scenery: [], routeKind: 'point-to-point',
    environmentId: 'desert', desertAppearance: { sceneryZones },
  }
  const geometry = buildTrackGeometry(track)
  const preview = raceZonePreview(scene, { track, geometry, night: true, animate: true })
  return { scene, textures, images, track, geometry, preview }
}

it.each(['placement', 'tiles', 'bulbs', 'complete'])('hands off the exact Strip bake during %s', stage => {
  const { scene, textures, images, track, geometry, preview } = stripFixture()
  const work = preview.prepare()
  while (!work.next().done) {
    if (stage === 'placement') break
    if (stage === 'tiles' && textures.create.mock.calls.length > 0) break
    if (stage === 'bulbs' && canvasContext.setTransform.mock.calls.some(call => call[0] === 160 / 108)) break
  }
  work.return()
  expect(images).toHaveLength(0)
  const renderer = raceZones(scene, { ...track }, geometry, true, true)
  expect(renderer).toBeDefined()
  preview.cancel()
  expect(textures.remove).not.toHaveBeenCalled()
  const frames = canvasContext.setTransform.mock.calls.filter(call => call[0] === 160 / 108)
  expect(frames.length).toBeGreaterThan(0)
  expect(frames.length % 4).toBe(0)
  const uploads = textures.create.mock.calls.length
  renderer?.updateWindow({ left: -512, top: -256, right: 512, bottom: 256 })
  renderer?.update(720)
  expect(images.length).toBeGreaterThan(0)
  expect(textures.create).toHaveBeenCalledTimes(uploads)
  renderer?.destroy()
  expect(textures.remove).toHaveBeenCalledTimes(uploads)
})

it('retains a painted Kids’ Room tile without landmarks through the race preview', () => {
  const { scene, textures } = rendererFixture()
  const track: Track = {
    ...createStarterTrack(asTrackId('room'), 0), environmentId: 'kids-room',
    kidsRoomAppearance: { sceneryZones: [{ x: 1, y: 1, kind: 'kids-cozy', density: 100, seed: 1 }] },
  }
  const geometry = buildTrackGeometry(track)
  const paint = vi.fn()
  const room = { bounds: { left: 0, top: 0, right: 256, bottom: 256 }, signature: 'room', paint }
  const prepare = vi.spyOn(presentation, 'prepareSceneryZones').mockReturnValueOnce({
    ...createZonePlacement([], geometry, [], []), scenes: () => new Map([['0:0', room]]),
  })
  try {
    const preview = raceZonePreview(scene, { track, geometry, night: true, animate: true })
    for (const _step of preview.prepare()) { /* Complete the preview before Start. */ }
    const renderer = raceZones(scene, track, geometry, true, true)
    expect(paint).toHaveBeenCalledOnce()
    expect(textures.create).toHaveBeenCalledOnce()
    expect(tilePixels).not.toHaveBeenCalled()
    renderer?.destroy()
    expect(textures.remove).toHaveBeenCalledOnce()
  } finally {
    prepare.mockRestore()
  }
})

it('resumes a partial preview through the launch loader without rebuilding any uploaded pages', () => {
  const { scene, track, geometry, textures, preview } = stripFixture()
  const work = preview.prepare()
  while (!work.next().done && !textures.create.mock.calls.length) { /* stop after one page */ }
  work.return()
  expect(textures.create).toHaveBeenCalled()
  const launch = raceZonePreview(scene, { track: structuredClone(track), geometry, night: true, animate: true })
  Array.from(launch.prepare())
  const uploads = textures.create.mock.calls.length
  const renderer = raceZones(scene, track, geometry, true, true)
  expect(textures.remove).not.toHaveBeenCalled()
  expect(textures.create).toHaveBeenCalledTimes(uploads)
  renderer?.destroy()
  expect(textures.remove).toHaveBeenCalledTimes(uploads)
})

it('keeps every prepared Strip texture when Start reads a separate copy of the same circuit', () => {
  const { scene, track, geometry, textures, preview } = stripFixture()
  for (const _step of preview.prepare()) { /* Finish before the second track read. */ }
  const uploads = textures.create.mock.calls.length
  expect(uploads).toBeGreaterThan(0)
  const renderer = raceZones(scene, structuredClone(track), geometry, true, true)
  expect(textures.remove).not.toHaveBeenCalled()
  expect(textures.create).toHaveBeenCalledTimes(uploads)
  renderer?.destroy()
  expect(textures.remove).toHaveBeenCalledTimes(uploads)
})

it('reuses equivalent Desert layouts but rejects edits to obstacles, paint or geometry', () => {
  const { scene, track, geometry } = stripFixture()
  const original: Track = {
    ...track, trees: [{ x: 128, y: 100 }], scenery: [{ x: 200, y: 100, kind: 'desert-cactus' }],
  }
  const prepare = vi.spyOn(presentation, 'prepareSceneryZones')
  try {
    raceZones(scene, original, geometry, true, true)?.destroy()
    raceZones(scene, { ...original }, geometry, false, false)?.destroy()
    raceZones(scene, structuredClone(original), geometry, true, true)?.destroy()
    expect(prepare).toHaveBeenCalledOnce()
    const edited = { ...original, trees: [{ x: 128, y: 100, scale: 1.5 }] }
    raceZones(scene, edited, geometry, true, true)?.destroy()
    const changed: Track = { ...edited, scenery: [{ x: 200, y: 100, kind: 'desert-boulder' }] }
    raceZones(scene, changed, geometry, true, true)?.destroy()
    const moved: Track = { ...changed, scenery: [{ x: 210, y: 100, kind: 'desert-boulder' }] }
    raceZones(scene, moved, geometry, true, true)?.destroy()
    const sceneryZones = moved.desertAppearance?.sceneryZones?.map(cell => ({ ...cell, seed: cell.seed + 1 })) ?? []
    const repainted = { ...moved, desertAppearance: { sceneryZones } }
    raceZones(scene, repainted, geometry, true, true)?.destroy()
    raceZones(scene, repainted, buildTrackGeometry(repainted), true, true)?.destroy()
    expect(prepare).toHaveBeenCalledTimes(6)
  } finally {
    prepare.mockRestore()
  }
})

it('cancels partially uploaded Strip art without resuming an abandoned preview', () => {
  const { textures, preview } = stripFixture()
  const work = preview.prepare()
  while (!work.next().done && !textures.create.mock.calls.length) { /* First ready tile */ }
  preview.cancel()
  preview.cancel()
  expect(work.next().done).toBe(true)
  expect(textures.create).toHaveBeenCalledOnce()
  expect(textures.remove).toHaveBeenCalledOnce()
})

it('retires a finished night preview before launching with motion disabled', () => {
  const { scene, textures, track, geometry, preview } = stripFixture()
  for (const _step of preview.prepare()) { /* Complete the preview */ }
  const uploads = textures.create.mock.calls.length
  expect(uploads).toBeGreaterThan(1)
  const renderer = raceZones(scene, track, geometry, true, false)
  preview.cancel()
  expect(textures.remove).toHaveBeenCalledTimes(uploads)
  expect(textures.create).toHaveBeenCalledTimes(uploads * 2 - 2)
  renderer?.destroy()
  expect(textures.remove).toHaveBeenCalledTimes(textures.create.mock.calls.length)
})

it('culls padded Strip buildings and their bulbs together and reveals them without another upload', () => {
  const { renderer, images, textures } = rendererFixture()
  const casino: ZoneItem = { ...crowd, feature: 'casino', kind: 'desert-strip', x: 384, angle: 0 }
  renderer.render([casino], true, true)
  renderer.updateWindow({ left: 0, right: 512, top: 0, bottom: 256 })
  expect(images).toHaveLength(2)
  const uploads = textures.create.mock.calls.length
  renderer.cullChunks(bounds => bounds.left < 256)
  expect(images.map(image => image.visible)).toEqual([false, false])
  renderer.cullChunks(bounds => bounds.left < 512)
  expect(images.map(image => image.visible)).toEqual([true, true])
  expect(textures.create).toHaveBeenCalledTimes(uploads)
})
