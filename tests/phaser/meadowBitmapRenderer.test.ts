import { describe, expect, it, vi } from 'vitest'
import type Phaser from 'phaser'
import { BitmapTileRenderer, BitmapTileUploadScheduler, createMeadowBitmapRenderer, selectAheadTiles, type UploadRequest, type BitmapWorkObserver } from '@/phaser/rendering/meadowBitmapRenderer'

import { CoarseTerrainBitmapTiles, COARSE_SOURCE_TILES_PER_FRAME, type BakeableBitmapTiles } from '@/presentation/environments/meadowBitmapTiles'
import * as bitmapLayers from '@/presentation/environments/meadowBitmapTiles'
import { buildTrackGeometry, type TrackGeometry } from '@/domain/track/trackGeometry'
import * as bitmapArt from '@/presentation/environments/meadowBitmapArt'
import { GROUND_TILE_SIZE } from '@/presentation/environments/groundTexture'
import type { TerrainMap } from '@/domain/model'

const view = {
  centerX: 128,
  centerY: 128,
  width: 400,
  height: 300,
  zoom: 1,
  rotation: -Math.PI / 2,
}

describe('editor terrain zoom', () => {
  it('forwards the painted road districts only on Cityscape commits', () => {
    const { scene, scheduler } = schedulerFixture()
    scheduler.destroy()
    Object.assign(scene, { events: { once: vi.fn(), off: vi.fn() } })
    const createRoad = vi.spyOn(bitmapLayers, 'createEditorRoadBitmapLayers').mockReturnValue(undefined)
    const terrain: TerrainMap = { cellSize: 32, cells: [] }
    const geometry = buildTrackGeometry({ routeKind: 'point-to-point', points: [], terrain })
    const roadZones = [{ x: 1, y: 1, kind: 'city-industrial', density: 100, seed: 1 }] as const
    const renderer = createMeadowBitmapRenderer(scene, 'local-ground')
    try {
      const settings = { night: false, environment: 'cityscape', roadZones } as const
      renderer.update(geometry, terrain, '', { ...settings, gestureActive: true })
      expect(createRoad).not.toHaveBeenCalled()
      renderer.update(geometry, terrain, '', { ...settings, gestureActive: false })
      expect(createRoad).toHaveBeenLastCalledWith(geometry, false, 'cityscape', 'local-ground', roadZones)
      renderer.update(geometry, terrain, '', { ...settings, roadZones: [], gestureActive: false })
      expect(createRoad).toHaveBeenLastCalledWith(geometry, false, 'cityscape', 'local-ground')
      renderer.update(geometry, terrain, '', { ...settings, environment: 'grass', gestureActive: false })
      expect(createRoad).toHaveBeenLastCalledWith(geometry, false, 'grass', 'local-ground')
    } finally {
      renderer.destroy()
      createRoad.mockRestore()
    }
  })

  it('keeps hill and water textures in a bounded coarse window beyond the detailed tile budget', () => {
    const art = vi.spyOn(bitmapArt, 'getEnvironmentBitmapArt').mockReturnValue({} as bitmapArt.EnvironmentBitmapArt)
    try {
      const geometry = buildTrackGeometry({ routeKind: 'point-to-point',
        points: [{ x: 0, y: 320, surface: 'street' }, { x: 240, y: 320, surface: 'street' }],
        terrain: { cellSize: 32, cells: Array.from({ length: 100 }, (_, index) => ({
          column: (index % 10) * 8, row: Math.floor(index / 10) * 8,
          kind: index % 2 ? 'water' as const : 'hill' as const,
        })) },
      })
      const bounds = { left: -512, top: -512, right: 3200, bottom: 3200 }
      for (const source of [bitmapLayers.createEditorHillBitmapTiles(geometry, false, 'grass', 24),
        bitmapLayers.createEditorWaterBitmapTiles(geometry, false, 'grass', 24)]) {
        if (!source) throw new Error('Missing terrain tile source')
        expect(source.all().length).toBeGreaterThan(24)
        const visible = source.visible({ ...view, zoom: 0.1 }, bounds)
        expect(visible.length).toBeGreaterThan(0)
        expect(visible.length).toBeLessThanOrEqual(24)
        expect(visible.some(tile => (tile.worldSize ?? GROUND_TILE_SIZE) > GROUND_TILE_SIZE)).toBe(true)
      }
    } finally { art.mockRestore() }
  })
})

describe('coarse terrain tile composition', () => {
  it('terminates for a tiny budget when source tiles straddle both world axes', () => {
    const source: BakeableBitmapTiles = {
      all: () => [-1, 0].flatMap(y => [-1, 0].map(x => ({ x, y, variant: 0 }))),
      visible: () => [],
      image: () => ({} as HTMLCanvasElement),
      bake: () => ({} as HTMLCanvasElement),
      tileContentKey: key => key,
    }
    const tiles = new CoarseTerrainBitmapTiles(source, 1)
    expect(tiles.visible({ ...view, zoom: 0.01 }, { left: -512, top: -512, right: 512, bottom: 512 })).toEqual([])
  })

  it('keeps current-window subtile mappings when prefetch queries another LOD', () => {
    const sourceTiles = Array.from({ length: 64 }, (_, index) => ({ x: index % 8, y: Math.floor(index / 8), variant: 0 }))
    const baked: string[] = []
    const source: BakeableBitmapTiles = {
      all: () => sourceTiles,
      visible: () => [],
      image: () => ({} as HTMLCanvasElement),
      bake: tile => { baked.push(`${tile.x}:${tile.y}`); return {} as HTMLCanvasElement },
      tileContentKey: key => key,
    }
    const drawImage = vi.fn()
    vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage }) }) })
    try {
      const tiles = new CoarseTerrainBitmapTiles(source, 4)
      const current = tiles.visible({ ...view, zoom: 0.1 }, { left: 0, top: 0, right: 511, bottom: 511 })
      const prefetch = tiles.visible({ ...view, zoom: 0.1 }, { left: -512, top: -512, right: 2047, bottom: 2047 })
      expect(current[0]?.worldSize).toBe(512)
      expect(prefetch.some(tile => tile.worldSize === 1024)).toBe(true)
      if (!current[0]) throw new Error('Missing current coarse terrain tile')
      tiles.image(current[0])
      expect(baked).toEqual(['0:0', '1:0', '0:1', '1:1'])
      expect(drawImage).toHaveBeenCalledTimes(4)
    } finally { vi.unstubAllGlobals() }
  })

  it('preserves all terrain while spreading large coarse composition across bounded steps', () => {
    const sourceTiles = Array.from({ length: 1024 }, (_, index) => ({ x: index, y: 0, variant: 0 }))
    const bake = vi.fn(() => ({} as HTMLCanvasElement))
    const drawImage = vi.fn()
    vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage }) }) })
    try {
      const tiles = new CoarseTerrainBitmapTiles({
        all: () => sourceTiles, visible: () => [], image: () => ({} as HTMLCanvasElement), bake,
        tileContentKey: key => key,
      }, 1)
      const [coarse] = tiles.visible({ ...view, zoom: 0.001 }, { left: 0, top: -1, right: 1024 * GROUND_TILE_SIZE, bottom: 1 })
      if (!coarse) throw new Error('Missing large coarse terrain tile')
      tiles.image(coarse)
      expect(bake).toHaveBeenCalledTimes(COARSE_SOURCE_TILES_PER_FRAME)
      expect(tiles.isPrepared(coarse)).toBe(false)
      while (!tiles.isPrepared(coarse)) {
        const previousCalls = bake.mock.calls.length
        tiles.image(coarse)
        expect(bake.mock.calls.length - previousCalls).toBeLessThanOrEqual(COARSE_SOURCE_TILES_PER_FRAME)
      }
      expect(bake).toHaveBeenCalledTimes(sourceTiles.length)
    } finally { vi.unstubAllGlobals() }
  })
})

describe('selectAheadTiles', () => {
  it('selects a bounded set of forward tiles and excludes visible tiles', () => {
    const visible = [{ x: 0, y: 0, variant: 0 }]
    const candidates = [
      { x: -1, y: 0, variant: 0 },
      { x: 1, y: 0, variant: 0 },
      { x: 2, y: 0, variant: 0 },
      { x: 0, y: 1, variant: 0 },
      { x: 0, y: 0, variant: 0 },
    ]

    expect(selectAheadTiles(view, visible, candidates, 1)).toEqual([{ x: 1, y: 0, variant: 0 }])
    expect(selectAheadTiles(view, visible, candidates, 0)).toEqual([])
  })

  it('follows the camera heading after rotation', () => {
    const rotated = { ...view, rotation: 0 }
    const candidates = [
      { x: 0, y: -1, variant: 0 },
      { x: 0, y: 1, variant: 0 },
    ]

    expect(selectAheadTiles(rotated, [], candidates, 2)).toEqual([{ x: 0, y: -1, variant: 0 }])
  })
})

function schedulerFixture(observe?: BitmapWorkObserver) {
  let clock = 0
  const listeners = new Map<string, () => void>()
  const scene = { game: {
    loop: { rawDelta: 1000 / 60 },
    events: {
      on: (name: string, callback: () => void) => listeners.set(name, callback),
      off: (name: string, callback: () => void) => {
        if (listeners.get(name) === callback) listeners.delete(name)
      },
    },
  } } as unknown as Phaser.Scene
  const scheduler = new BitmapTileUploadScheduler(scene, () => clock, observe)
  const frame = (elapsed = 2) => {
    listeners.get('prestep')?.()
    clock += elapsed
    listeners.get('postrender')?.()
    clock += 20
  }
  const canvas = {} as HTMLCanvasElement
  const makeOwner = (order: number) => {
    const resident = new Set<string>()
    const owner = {
      wants: (key: string) => !resident.has(key),
      prepare: vi.fn(() => canvas),
      upload: vi.fn((_tile: UploadRequest['tile'], key: string, _canvas: HTMLCanvasElement) => { resident.add(key) }),
    }
    const request = (x: number, priority: number): UploadRequest => ({
      owner, tile: { x, y: 0, variant: 0 }, key: `${x}:0`, priority,
      primaryDistance: x, secondaryDistance: 0, layerOrder: order, ownerOrder: order,
    })
    return { owner, request, resident }
  }
  return { scheduler, frame, makeOwner, listeners, scene, canvas, advance: (ms: number) => { clock += ms } }
}

describe('BitmapTileUploadScheduler', () => {
  it('warms only the visible startup window across layers', () => {
    const { scheduler, makeOwner, frame } = schedulerFixture()
    const road = makeOwner(0)
    const terrain = makeOwner(1)
    scheduler.replace(road.owner, [road.request(1, 0), road.request(2, 1)])
    scheduler.replace(terrain.owner, [terrain.request(3, 0)])
    scheduler.warmVisible()
    expect([...road.resident]).toEqual(['1:0'])
    expect([...terrain.resident]).toEqual(['3:0'])
    frame()
    expect(road.owner.prepare).toHaveBeenCalledTimes(2)
    expect(road.owner.upload).toHaveBeenCalledTimes(1)
    frame()
    expect([...road.resident]).toEqual(['1:0', '2:0'])
  })

  it('does not start work on a busy frame and separates canvas preparation from upload', () => {
    const { scheduler, makeOwner, frame } = schedulerFixture()
    const road = makeOwner(0)
    const terrain = makeOwner(1)
    scheduler.replace(road.owner, [road.request(1, 1)])
    scheduler.replace(terrain.owner, [terrain.request(2, 0)])
    frame(15)
    expect(road.owner.prepare).not.toHaveBeenCalled()
    expect(terrain.owner.prepare).not.toHaveBeenCalled()
    frame()
    expect(terrain.owner.prepare).toHaveBeenCalledTimes(1)
    expect(terrain.owner.upload).not.toHaveBeenCalled()
    expect(road.owner.prepare).not.toHaveBeenCalled()
    frame()
    expect([...terrain.resident]).toEqual(['2:0'])
    expect(road.owner.prepare).not.toHaveBeenCalled()
  })

  it('attributes deferred canvas and GPU registration work to separate frames', () => {
    const observe = vi.fn()
    const { scheduler, frame, makeOwner, advance } = schedulerFixture(observe)
    const road = makeOwner(0)
    road.owner.prepare.mockImplementation(() => {
      advance(7)
      return {} as HTMLCanvasElement
    })
    road.owner.upload.mockImplementation(() => { advance(11) })
    scheduler.replace(road.owner, [road.request(1, 0)])
    frame()
    expect(observe).toHaveBeenCalledExactlyOnceWith({
      operation: 'prepare', layer: 0, tile: '1:0', priority: 0, durationMs: 7,
    })
    frame()
    expect(observe).toHaveBeenLastCalledWith({
      operation: 'upload', layer: 0, tile: '1:0', priority: 0, durationMs: 11,
    })
    scheduler.destroy()
  })

  it('drops a canceled prepared tile and unregisters both callbacks on shutdown', () => {
    const { scheduler, makeOwner, frame, listeners } = schedulerFixture()
    const road = makeOwner(0)
    scheduler.replace(road.owner, [road.request(1, 0)])
    frame()
    scheduler.cancel(road.owner)
    frame()
    expect(road.owner.upload).not.toHaveBeenCalled()
    scheduler.destroy()
    expect(listeners.size).toBe(0)
  })

  it('prioritizes new visible work over already prepared speculation', () => {
    const { scheduler, makeOwner, frame } = schedulerFixture()
    const road = makeOwner(0)
    const terrain = makeOwner(1)
    scheduler.replace(road.owner, [road.request(1, 1)])
    frame()
    scheduler.replace(terrain.owner, [terrain.request(2, 0)])
    frame()
    expect(terrain.owner.prepare).toHaveBeenCalledTimes(1)
    expect(road.owner.upload).not.toHaveBeenCalled()
    frame()
    expect([...terrain.resident]).toEqual(['2:0'])
  })

  it('keeps a multi-frame preparation hidden until its final chunk is ready', () => {
    const { scheduler, makeOwner, frame } = schedulerFixture()
    const terrain = makeOwner(1)
    let chunksRemaining = 2
    terrain.owner.prepare.mockImplementation(() => {
      chunksRemaining--
      return {} as HTMLCanvasElement
    })
    Object.assign(terrain.owner, { isPrepared: () => chunksRemaining <= 0 })
    scheduler.replace(terrain.owner, [terrain.request(0, 0)])
    frame()
    expect(terrain.owner.upload).not.toHaveBeenCalled()
    frame()
    expect(terrain.owner.upload).not.toHaveBeenCalled()
    frame()
    expect(terrain.owner.upload).toHaveBeenCalledTimes(1)
    scheduler.destroy()
  })
})

describe('BitmapTileRenderer', () => {
  it('uploads an isolated WebGL tile once with both axes clamped and releases unclaimed uploads', () => {
    const { scheduler, scene, canvas } = schedulerFixture()
    const source = { width: 256, height: 256 }
    const createCanvasTexture = vi.fn(() => source)
    const deleteTexture = vi.fn()
    Object.assign(scene.game, { renderer: { createCanvasTexture, deleteTexture } })
    const addGLTexture = vi.fn(() => null)
    Object.assign(scene, { textures: { addGLTexture } })
    const tile = { x: -1, y: 0, variant: 0 }
    const tiles = { visible: () => [tile], image: () => canvas }
    const layer = new BitmapTileRenderer(scene, scheduler, tiles, { depth: 0, layerOrder: 0 })
    layer.render(view)
    expect(() => scheduler.warmVisible()).toThrow('Could not register Meadow bitmap tile')
    expect(createCanvasTexture).toHaveBeenCalledExactlyOnceWith(canvas, true)
    expect(addGLTexture).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('meadow-layer-'), source)
    expect(deleteTexture).toHaveBeenCalledExactlyOnceWith(source)
    layer.destroy()
    scheduler.destroy()
  })

  it('invalidates zoom LOD and replaces pending old-resolution work', () => {
    const { scheduler, scene, frame } = schedulerFixture()
    const uploaded: string[] = []
    Object.assign(scene, {
      textures: { addCanvas: (key: string) => { uploaded.push(key); return {} }, remove: () => undefined },
      add: {
        image: () => {
          const image = {
            setOrigin: () => image, setDepth: () => image, setVisible: () => image,
            setDisplaySize: () => image, destroy: () => undefined,
          }
          return image
        },
      },
    })
    const tiles = {
      visible: vi.fn((currentView: typeof view) => [{
        x: 0, y: 0, variant: 0, worldSize: currentView.zoom < 0.18 ? 512 : 256,
      }]),
      image: vi.fn(() => ({} as HTMLCanvasElement)),
    }
    const renderer = new BitmapTileRenderer(scene, scheduler, tiles, { depth: 0, layerOrder: 1, tileLimit: 4, coherentWindow: true })
    const bounds = { left: 0, top: 0, right: 511, bottom: 511 }
    renderer.render({ ...view, zoom: 0.3 }, bounds)
    frame() // Prepare the detailed tile, but leave it pending upload.
    renderer.render({ ...view, zoom: 0.1 }, bounds)
    expect(tiles.visible).toHaveBeenCalledTimes(4)
    frame()
    frame()
    expect(uploaded).toHaveLength(1)
    expect(uploaded[0]).toContain(':0:0:512')
    renderer.destroy()
    scheduler.destroy()
  })

  it.each([false, true])('reveals a complete window and retains visible terrain on pan only when configured (%s)', retainVisibleTerrain => {
    const { scheduler, scene, frame } = schedulerFixture()
    const images: { visible: boolean }[] = []
    Object.assign(scene, {
      textures: { addCanvas: () => ({}), remove: () => undefined },
      add: {
        image: () => {
          const image = {
            visible: true,
            setOrigin: () => image,
            setDepth: () => image,
            setVisible: (visible: boolean) => { image.visible = visible; return image },
            setDisplaySize: () => image, destroy: () => undefined,
          }
          images.push(image)
          return image
        },
      },
    })
    let tileOffset = 0
    const renderer = new BitmapTileRenderer(scene, scheduler, {
      visible: (currentView: typeof view) => Array.from({ length: 2 }, (_, x) => ({
        x: x + tileOffset, y: 0, variant: 0, worldSize: currentView.zoom < 0.18 ? 512 : 256,
      })),
      image: () => ({} as HTMLCanvasElement),
    }, { depth: 0, layerOrder: 1, tileLimit: 48, coherentWindow: true, retainVisibleTerrain })
    renderer.render(view)
    frame()
    frame()
    expect(images).toHaveLength(1)
    expect(renderer.hasReadyWindow()).toBe(false)
    expect(images.every(image => !image.visible)).toBe(true)
    frame()
    frame()
    expect(images).toHaveLength(2)
    expect(renderer.hasReadyWindow()).toBe(true)
    expect(images.every(image => image.visible)).toBe(true)

    tileOffset = 1
    renderer.render({ ...view, centerX: view.centerX + 4096 })
    expect(renderer.hasReadyWindow()).toBe(false)
    expect(images.filter(image => image.visible)).toHaveLength(retainVisibleTerrain ? 1 : 0)
    frame()
    frame()
    expect(images).toHaveLength(3)
    expect(images.filter(image => image.visible)).toHaveLength(2)
    tileOffset = 0
    renderer.render(view)
    expect(renderer.hasReadyWindow()).toBe(true)
    expect(images.filter(image => image.visible)).toHaveLength(2)
    expect(images).toHaveLength(3)
    // A different LOD must never overlap previously visible terrain.
    renderer.render({ ...view, zoom: 0.1 })
    expect(renderer.hasReadyWindow()).toBe(false)
    expect(images.every(image => !image.visible)).toBe(true)
    scheduler.warmVisible()
    expect(renderer.hasReadyWindow()).toBe(true)
    expect(images.slice(0, 3).every(image => !image.visible)).toBe(true)
    expect(images.filter(image => image.visible)).toHaveLength(2)
    renderer.setSuspended(true)
    expect(renderer.hasReadyWindow()).toBe(false)
    renderer.destroy()
    scheduler.destroy()
  })



  it('retains offscreen textures within capacity and reuses them on return', () => {
    const { scheduler, scene, frame } = schedulerFixture()
    const registered = new Set<string>()
    const removed: string[] = []
    const canvas = {} as HTMLCanvasElement
    Object.assign(scene, {
      textures: {
        addCanvas: (key: string) => { registered.add(key); return {} },
        remove: (key: string) => { registered.delete(key); removed.push(key) },
      },
      add: {
        image: () => {
          const image = {
            visible: true,
            setOrigin: () => image,
            setDepth: () => image,
            setVisible: (visible: boolean) => { image.visible = visible; return image },
            destroy: () => undefined,
          }
          return image
        },
      },
    })
    let tileOffset = 0
    const tiles = {
      visible: vi.fn(() => Array.from({ length: 12 }, (_, x) => ({ x: x + tileOffset, y: 0, variant: 0 }))),
      image: vi.fn(() => canvas),
    }
    const renderer = new BitmapTileRenderer(scene, scheduler, tiles, { depth: 0, layerOrder: 0 })
    const initial = { ...view, rotation: 0 }
    renderer.render(initial)
    scheduler.warmVisible()
    expect(registered.size).toBe(12)
    renderer.render(initial)
    expect(tiles.visible).toHaveBeenCalledTimes(1)

    tileOffset = 12
    renderer.render({ ...initial, centerX: initial.centerX + 4096 })
    scheduler.warmVisible()
    expect(registered.size).toBe(24)
    expect(removed).toHaveLength(0)
    for (let i = 0; i < 12; i++) frame()
    expect(registered.size).toBe(24)
    expect(removed).toHaveLength(0)
    const coverage: number[] = []
    renderer.writeCoverage(coverage)
    expect(coverage).toEqual([12, 12, 24])
    tileOffset = 0
    renderer.render(initial)
    scheduler.warmVisible()
    expect(tiles.image).toHaveBeenCalledTimes(24)
    expect(registered.size).toBe(24)
    expect(removed).toHaveLength(0)
    renderer.destroy()
    scheduler.destroy()
    expect(registered.size).toBe(0)
  })

  it('never grows the GPU cache beyond 48 or evicts a current tile for a stale one', () => {
    const { scheduler, scene } = schedulerFixture()
    const registered = new Set<string>()
    let peak = 0
    Object.assign(scene, {
      textures: {
        addCanvas: (key: string) => { registered.add(key); peak = Math.max(peak, registered.size); return {} },
        remove: (key: string) => { registered.delete(key) },
      },
      add: {
        image: () => {
          const image = {
            visible: true,
            setOrigin: () => image,
            setDepth: () => image,
            setVisible: (visible: boolean) => { image.visible = visible; return image },
            destroy: () => undefined,
          }
          return image
        },
      },
    })
    let tileOffset = 0
    const renderer = new BitmapTileRenderer(scene, scheduler, {
      visible: () => Array.from({ length: 48 }, (_, x) => ({ x: x + tileOffset, y: 0, variant: 0 })),
      image: () => ({} as HTMLCanvasElement),
    }, { depth: 0, layerOrder: 0 })
    renderer.render(view)
    scheduler.warmVisible()
    tileOffset = 24
    renderer.render({ ...view, centerX: view.centerX + 8192 })
    scheduler.warmVisible()
    expect(peak).toBe(48)
    expect(registered.size).toBe(48)
    expect([...registered].every(key => Number(key.split(':')[1]) >= 24)).toBe(true)
    renderer.destroy()
    scheduler.destroy()
  })
})

describe('editor water cache lifecycle', () => {
  it('reuses unchanged road textures after an edit and refreshes only changed tile content', () => {
    const { scene, scheduler } = schedulerFixture()
    scheduler.destroy()
    const uploaded = vi.fn(() => ({}))
    const registered = new Set<string>()
    const roadImages: { visible: boolean }[] = []
    const removed: string[] = []
    Object.assign(scene, {
      events: { once: vi.fn(), off: vi.fn() },
      textures: {
        addCanvas: (key: string) => { registered.add(key); uploaded(); return {} },
        remove: (key: string) => { registered.delete(key); removed.push(key) },
      },
      add: {
        image: () => {
          const image = {
            visible: true,
            setOrigin: () => image,
            setDepth: () => image,
            setVisible: (visible: boolean) => { image.visible = visible; return image },
            destroy: vi.fn(),
          }
          roadImages.push(image)
          return image
        },
      },
    })
    const source = (rightKey: string) => ({
      visible: () => [{ x: 0, y: 0, variant: 0 }, { x: 1, y: 0, variant: 0 }],
      image: vi.fn(() => ({} as HTMLCanvasElement)),
      all: () => [{ x: 0, y: 0, variant: 0 }, { x: 1, y: 0, variant: 0 }],
      bake: () => ({} as HTMLCanvasElement),
      tileContentKey: (key: string) => key === '0:0' ? 'unchanged' : rightKey,
    })
    const first = source('before edit')
    const edited = source('after edit')
    const createRoad = vi.spyOn(bitmapLayers, 'createEditorRoadBitmapLayers')
      .mockReturnValueOnce({ road: first, bridgeApproach: undefined, bridgeDeck: undefined })
      .mockReturnValue({ road: edited, bridgeApproach: undefined, bridgeDeck: undefined })
    const renderer = createMeadowBitmapRenderer(scene)
    try {
      const terrain: TerrainMap = { cellSize: 32, cells: [] }
      const geometry = () => ({} as TrackGeometry)
      renderer.update(geometry(), terrain, '', { gestureActive: false, night: false, environment: 'grass' })
      renderer.render(view)
      renderer.warmVisible()
      expect(uploaded).toHaveBeenCalledTimes(2)
      const stableTexture = [...registered].find(key => key.endsWith(':0:0'))
      expect(stableTexture).toBeDefined()

      renderer.update(geometry(), terrain, '', { gestureActive: false, night: false, environment: 'grass' })
      expect(removed).toHaveLength(1)
      expect(removed[0]).toMatch(/:1:0$/)
      expect(registered.has(stableTexture ?? '')).toBe(true)
      renderer.render(view)
      expect(roadImages[0]?.visible).toBe(false)
      renderer.warmVisible()
      expect(roadImages[0]?.visible).toBe(true)
      expect(uploaded).toHaveBeenCalledTimes(3)
      expect(registered.has(stableTexture ?? '')).toBe(true)
    } finally {
      renderer.destroy()
      createRoad.mockRestore()
    }
  })

  it.each(['grass', 'desert', 'cityscape', 'kids-room'] as const)('retains unchanged terrain across road edits in %s', (environment) => {
    const { scene, scheduler } = schedulerFixture()
    scheduler.destroy()
    const uploaded = vi.fn(() => ({}))
    const removed = vi.fn()
    Object.assign(scene, {
      events: { once: vi.fn(), off: vi.fn() },
      textures: { addCanvas: uploaded, remove: removed },
      add: {
        image: () => {
          const image = {
            visible: true,
            setOrigin: () => image,
            setDepth: () => image,
            setVisible: (visible: boolean) => { image.visible = visible; return image },
            destroy: vi.fn(),
          }
          return image
        },
      },
    })
    const source = (visible: boolean) => ({
      visible: () => visible ? [{ x: 0, y: 0, variant: 0 }] : [],
      image: vi.fn(() => ({} as HTMLCanvasElement)),
      all: () => [],
      bake: () => ({} as HTMLCanvasElement),
    })
    const water = { ...source(true), tileContentKey: () => 'same water' }
    const empty = source(false)
    const createWater = vi.spyOn(bitmapLayers, 'createEditorWaterBitmapTiles').mockReturnValue(water)
    const createRoad = vi.spyOn(bitmapLayers, 'createEditorRoadBitmapLayers').mockReturnValue({
      road: empty, bridgeApproach: undefined, bridgeDeck: undefined,
    })
    const renderer = createMeadowBitmapRenderer(scene)
    const terrain: TerrainMap = { cellSize: 32, cells: [{ column: 0, row: 0, kind: 'water' }] }
    const geometry = () => ({} as TrackGeometry)
    try {
      renderer.update(geometry(), terrain, '', { gestureActive: false, night: false, environment })
      renderer.render(view)
      renderer.warmVisible()
      expect(uploaded).toHaveBeenCalledTimes(1)
      expect(water.image).toHaveBeenCalledTimes(1)

      renderer.update(geometry(), terrain, '', { gestureActive: true, night: false, environment })
      expect(renderer.hasRoadLayers()).toBe(false)
      renderer.render(view)
      renderer.warmVisible()
      renderer.update(geometry(), terrain, '', { gestureActive: false, night: false, environment })
      renderer.render(view)
      renderer.warmVisible()
      expect(createWater).toHaveBeenCalledTimes(1)
      expect(uploaded).toHaveBeenCalledTimes(1)
      expect(removed).not.toHaveBeenCalled()
      expect(renderer.hasRoadLayers()).toBe(true)

      renderer.update(geometry(), { ...terrain, cells: [] }, '', { gestureActive: false, night: false, environment })
      expect(removed).toHaveBeenCalledTimes(1)
      expect(renderer.coverage()[5]).toBe(0)

      const hillSource = (changed: boolean) => ({
        ...source(true),
        visible: () => [{ x: 0, y: 0, variant: 0 }, { x: 1, y: 0, variant: 0 }],
        tileContentKey: (key: string) => key === '0:0' && changed ? 'new slope' : 'same slope',
      })
      const firstHill = hillSource(false)
      const nextHill = hillSource(true)
      const createHill = vi.spyOn(bitmapLayers, 'createEditorHillBitmapTiles')
        .mockReturnValueOnce(firstHill).mockReturnValue(nextHill)
      try {
        const mixed: TerrainMap = { cellSize: 32, cells: [
          { column: 0, row: 0, kind: 'water' },
          { column: 1, row: 0, kind: 'hill' },
        ] }
        renderer.update(geometry(), mixed, 'near', { gestureActive: false, night: false, environment })
        renderer.render(view)
        renderer.warmVisible()
        const before = uploaded.mock.calls.length
        const removals = removed.mock.calls.length
        renderer.update(geometry(), mixed, 'near', { gestureActive: true, night: false, environment })
        renderer.update(geometry(), mixed, 'near', { gestureActive: false, night: false, environment })
        renderer.render(view)
        renderer.warmVisible()
        expect(createHill).toHaveBeenCalledTimes(1)
        expect(uploaded).toHaveBeenCalledTimes(before)
        expect(removed).toHaveBeenCalledTimes(removals)

        renderer.update(geometry(), mixed, 'changed-nearby-road', { gestureActive: true, night: false, environment })
        renderer.render(view)
        renderer.warmVisible()
        expect(createHill).toHaveBeenCalledTimes(1)
        expect(removed).toHaveBeenCalledTimes(removals)
        renderer.update(geometry(), mixed, 'changed-nearby-road', { gestureActive: false, night: false, environment })
        renderer.render(view)
        renderer.warmVisible()
        expect(createHill).toHaveBeenCalledTimes(2)
        expect(uploaded).toHaveBeenCalledTimes(before + 1)
        expect(removed).toHaveBeenCalledTimes(removals + 1)
        expect(nextHill.image).toHaveBeenCalledTimes(1)
        expect(createWater).toHaveBeenLastCalledWith(expect.anything(), false, environment, 24)
        expect(createHill).toHaveBeenLastCalledWith(expect.anything(), false, environment, 24)

        // A terrain brush changes the map identity. Preserve exact matching
        // GPU tiles, even across the suspended gesture and its subsequent commit.
        const edited: TerrainMap = { ...mixed, cells: [...mixed.cells, { column: 2, row: 0, kind: 'hill', level: 2 }] }
        const waterAfterPaint = { ...water, image: vi.fn(() => ({} as HTMLCanvasElement)) }
        const hillAfterPaint = hillSource(false)
        createWater.mockReturnValue(waterAfterPaint)
        createHill.mockReturnValue(hillAfterPaint)
        const beforePaint = uploaded.mock.calls.length
        const removedBeforePaint = removed.mock.calls.length
        renderer.update(geometry(), edited, 'painted-level-two', { gestureActive: true, night: false, environment })
        renderer.render(view)
        renderer.warmVisible()
        expect(removed).toHaveBeenCalledTimes(removedBeforePaint)
        renderer.update(geometry(), edited, 'painted-level-two', { gestureActive: false, night: false, environment })
        renderer.render(view)
        renderer.warmVisible()
        expect(uploaded).toHaveBeenCalledTimes(beforePaint + 1)
        expect(removed).toHaveBeenCalledTimes(removedBeforePaint + 1)
        expect(hillAfterPaint.image).toHaveBeenCalledTimes(1)
        expect(waterAfterPaint.image).not.toHaveBeenCalled()
      } finally {
        createHill.mockRestore()
      }
    } finally {
      renderer.destroy()
      createWater.mockRestore()
      createRoad.mockRestore()
    }
  })
})


describe('regional terrain cache identity with real geometry', () => {
  it('changes hill painter inputs only near a road edit and leaves water unchanged', () => {
    // No GPU or canvas is needed to compare the actual ordered geometry fed
    // into each tile painter. Keep two separated hills on the same terrain.
    const cells = Array.from({ length: 64 }, (_, index) => ({
      column: 2 + index % 8, row: 2 + Math.floor(index / 8), kind: 'hill' as const,
    }))
    const distantColumn = Math.ceil(6 * GROUND_TILE_SIZE / 32)
    const terrain: TerrainMap = {
      cellSize: 32,
      cells: [
        ...cells,
        ...cells.map(cell => ({ ...cell, column: cell.column + distantColumn })),
        { column: 14, row: 14, kind: 'water' },
      ],
    }
    const geometry = (y: number) => buildTrackGeometry({
      routeKind: 'point-to-point', terrain,
      points: [
        { x: -400, y, surface: 'street' },
        { x: 600, y, surface: 'street' },
      ],
    })
    const art = vi.spyOn(bitmapArt, 'getEnvironmentBitmapArt')
      .mockReturnValue({} as bitmapArt.EnvironmentBitmapArt)
    try {
      const before = geometry(144)
      const after = geometry(-400)
      const oldHill = bitmapLayers.createEditorHillBitmapTiles(before, false, 'grass', 24)
      const newHill = bitmapLayers.createEditorHillBitmapTiles(after, false, 'grass', 24)
      const oldWater = bitmapLayers.createEditorWaterBitmapTiles(before, false, 'grass', 24)
      const newWater = bitmapLayers.createEditorWaterBitmapTiles(after, false, 'grass', 24)
      if (!oldHill || !newHill || !oldWater || !newWater) throw new Error('Missing terrain tile source')
      const keys = (source: bitmapLayers.BakeableBitmapTiles) =>
        source.all().map(tile => `${tile.x}:${tile.y}`).sort()
      const local = keys(oldHill).filter(key => Number(key.split(':')[0]) < 3)
      const distant = keys(oldHill).filter(key => Number(key.split(':')[0]) >= 3)
      expect(local.length).toBeGreaterThan(0)
      expect(distant.length).toBeGreaterThan(0)
      expect(local.some(key => oldHill.tileContentKey?.(key) !== newHill.tileContentKey?.(key))).toBe(true)
      for (const key of distant) {
        expect(oldHill.tileContentKey?.(key)).toBeDefined()
        expect(newHill.tileContentKey?.(key)).toBe(oldHill.tileContentKey?.(key))
      }
      expect(keys(newWater)).toEqual(keys(oldWater))
      expect(keys(oldWater).length).toBeGreaterThan(0)
      for (const key of keys(oldWater)) {
        expect(newWater.tileContentKey?.(key)).toBe(oldWater.tileContentKey?.(key))
      }
    } finally {
      art.mockRestore()
    }
  })
})
