// @vitest-environment jsdom

import { mockCanvasContexts } from '../fixtures/visualCanvas'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type Phaser from 'phaser'
import type { SceneryZones } from '@/domain/track/sceneryZones'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { createRaceBitmapAtlas, prepareRaceAtlas } from '@/phaser/rendering/raceBitmapAtlas'
import { createRaceBitmapLayers } from '@/presentation/environments/meadowBitmapTiles'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'

const { bake } = vi.hoisted(() => ({ bake: vi.fn(() => document.createElement('canvas')) }))
vi.mock('@/presentation/environments/meadowBitmapTiles', () => ({
  createRaceBitmapLayers: vi.fn(() => ({
    road: { all: () => [{ x: 0, y: 0, variant: 0 }, { x: 1, y: 0, variant: 0 }], bake },
    terrain: { all: () => [], bake },
  })),
}))

function fixture() {
  mockCanvasContexts(() => ({ drawImage: vi.fn() }))
  const texture = { has: () => true } as unknown as Phaser.Textures.Texture
  const textures = { create: vi.fn(() => texture), addSpriteSheet: vi.fn(() => texture), remove: vi.fn() }
  const scene = { textures, events: { once: vi.fn(), off: vi.fn() } } as unknown as Phaser.Scene
  return { scene, textures, geometry: {} as TrackGeometry }
}

afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks() })

describe('race atlas preparation', () => {
  it('resumes a partial startup or flyover bake and reuses it across scene shutdown and restart', () => {
    const { scene, textures, geometry } = fixture()
    const work = prepareRaceAtlas(textures as never, geometry, false, 'grass')
    expect(work.next()).toEqual({ value: 1 / 3, done: false })
    work.return()
    expect(bake).toHaveBeenCalledTimes(1)
    const renderer = createRaceBitmapAtlas(scene, geometry, false, 'grass')
    expect(renderer).toBeDefined()
    expect(bake).toHaveBeenCalledTimes(2)
    expect(textures.create).toHaveBeenCalledTimes(1)
    renderer?.destroy()
    expect(textures.remove).not.toHaveBeenCalled()
    const restarted = createRaceBitmapAtlas(scene, geometry, false, 'grass')
    expect(bake).toHaveBeenCalledTimes(2)
    expect(textures.create).toHaveBeenCalledTimes(1)
    restarted?.destroy()
    // A different lighting variant replaces the idle cached atlas.
    expect(Array.from(prepareRaceAtlas(textures as never, geometry, true, 'grass'))).toEqual([1 / 3, 2 / 3, 1])
    expect(textures.remove).toHaveBeenCalledTimes(1)
    expect(bake).toHaveBeenCalledTimes(4)
  })

  it('reveals cached tiles as the camera moves within a single padded window', () => {
    const { scene, geometry } = fixture()
    const images: { visible: boolean }[] = []
    const bind = vi.fn()
    const image = () => {
      const tile = {
        x: 0, y: 0, visible: true, setTexture: bind,
        setOrigin() { return this }, setDepth() { return this }, setDisplaySize() { return this },
        setPosition(x: number, y: number) { this.x = x; this.y = y; return this },
        setVisible(visible: boolean) { this.visible = visible; return this },
        destroy: vi.fn(),
      }
      images.push(tile)
      return tile
    }
    Object.assign(scene, { add: { image } })
    const renderer = createRaceBitmapAtlas(scene, geometry, false, 'grass')
    const window = { left: 0, top: 0, right: 511, bottom: 255 }
    const view = { centerX: 128, centerY: 128, width: 100, height: 100, zoom: 1, rotation: 0 }
    renderer?.render(view, window)
    expect(images.map(tile => tile.visible)).toEqual([true, false])
    renderer?.render({ ...view, centerX: 256 }, window)
    expect(images.map(tile => tile.visible)).toEqual([true, true])
    renderer?.render({ ...view, centerX: 384 }, window)
    expect(images.map(tile => tile.visible)).toEqual([false, true])
    expect(renderer?.coverage().slice(0, 3)).toEqual([1, 1, 2])
    expect(bind).not.toHaveBeenCalled()

    // Keep the first slot, then move the second tile into it. Mutating the
    // same bounds object must not suppress a real change of tile coordinates.
    window.right = 255
    renderer?.render(view, window)
    expect(images.map(tile => tile.visible)).toEqual([true, false])
    expect(bind).not.toHaveBeenCalled()
    window.left = 256
    window.right = 511
    renderer?.render({ ...view, centerX: 384 }, window)
    expect(bind).toHaveBeenCalledOnce()
    expect(bind).toHaveBeenCalledWith(expect.any(String), '1')
    expect(images.map(tile => tile.visible)).toEqual([true, false])

    // An overview wider than the normal grid budget still finds sparse tiles.
    renderer?.render({ ...view, width: 900_000 }, { ...window, left: -400_000, right: 400_000 })
    expect(images.map(tile => tile.visible)).toEqual([true, true])
    expect(renderer?.coverage().slice(0, 3)).toEqual([2, 2, 2])
    renderer?.destroy()
  })

  it('bakes the wet atlas once per weather selection and reuses it on a wet rematch', () => {
    const { scene, geometry, textures } = fixture()
    for (const surface of ['none', 'wet', 'wet', 'none'] as const) {
      const renderer = createRaceBitmapAtlas(scene, geometry, false, 'grass', { surface })
      expect(renderer).toBeDefined()
      renderer?.destroy()
    }
    expect(bake).toHaveBeenCalledTimes(6)
    expect(textures.create).toHaveBeenCalledTimes(3)
  })

  it.each(['cityscape', 'kids-room'] as const)('keeps the partial flat %s night atlas across rain changes', environment => {
    const { scene, textures } = fixture()
    const geometry = buildTrackGeometry({ ...createStarterTrack(asTrackId('flat'), 0), terrain: EMPTY_TERRAIN })
    const work = prepareRaceAtlas(textures, geometry, true, environment)
    work.next()
    work.return()
    const wet = createRaceBitmapAtlas(scene, geometry, true, environment, { surface: 'wet' })
    wet?.destroy()
    const dry = createRaceBitmapAtlas(scene, geometry, true, environment)
    dry?.destroy()
    expect(bake).toHaveBeenCalledTimes(2)
    expect(textures.create).toHaveBeenCalledOnce()
    expect(textures.remove).not.toHaveBeenCalled()
  })

  it.each([
    ['grass', true, false], ['desert', true, false], ['cityscape', false, false], ['cityscape', true, true],
  ] as const)('repaints weather-sensitive %s tiles with night=%s and hills=%s', (environment, night, hills) => {
    const { textures } = fixture()
    const geometry = buildTrackGeometry({
      ...createStarterTrack(asTrackId('hill'), 0),
      terrain: hills ? { ...EMPTY_TERRAIN, cells: [{ column: 0, row: 0, kind: 'hill' }] } : EMPTY_TERRAIN,
    })
    Array.from(prepareRaceAtlas(textures, geometry, night, environment))
    Array.from(prepareRaceAtlas(textures, geometry, night, environment, { surface: 'wet' }))
    expect(textures.create).toHaveBeenCalledTimes(2)
    expect(textures.remove).toHaveBeenCalledOnce()
  })

  it.each(['grass', 'cityscape', 'desert', 'kids-room'] as const)(
    'activates hill projection in %s without adding atlas pages or rebaking on a motion change', environment => {
      const { scene, textures } = fixture()
      const geometry = buildTrackGeometry({
        ...createStarterTrack(asTrackId('two-heights'), 0),
        terrain: { ...EMPTY_TERRAIN, cells: [
          { column: 1, row: 1, kind: 'hill' }, { column: 2, row: 1, kind: 'hill', level: 2 },
        ] },
      })
      const still = createRaceBitmapAtlas(scene, geometry, true, environment, { motion: false })
      expect(still?.elevation).toBeUndefined()
      still?.destroy()
      const moving = createRaceBitmapAtlas(scene, geometry, true, environment, { motion: true })
      expect(moving?.elevation).toBeDefined()
      expect(textures.create).toHaveBeenCalledOnce()
      expect(bake).toHaveBeenCalledTimes(2)
      moving?.destroy()
    },
  )

  it('retires summer terrain when snow starts and reuses snowy terrain on restart', () => {
    const { scene, textures, geometry } = fixture()
    Array.from(prepareRaceAtlas(textures as never, geometry, false, 'grass'))
    Array.from(prepareRaceAtlas(textures as never, geometry, false, 'grass', { surface: 'snow' }))
    expect(textures.remove).toHaveBeenCalledTimes(1)
    expect(bake).toHaveBeenCalledTimes(4)
    const renderer = createRaceBitmapAtlas(scene, geometry, false, 'grass', { surface: 'snow' })
    expect(bake).toHaveBeenCalledTimes(4)
    renderer?.destroy()
    Array.from(prepareRaceAtlas(textures as never, geometry, false, 'grass'))
    expect(bake).toHaveBeenCalledTimes(6)
  })

  it.each([
    ['cityscape', 'city-industrial', 'city-downtown'],
    ['kids-room', 'kids-bricks', 'kids-crafts'],
  ] as const)('reuses a completed %s atlas across saved reads and retires it after a roadside edit', (environment, kind, editedKind) => {
    const { scene, textures, geometry } = fixture()
    const roadZones: SceneryZones = [{ x: -2, y: 3, kind, density: 100, seed: 0 }]
    const changed = roadZones.map(cell => ({ ...cell, kind: editedKind }))
    Array.from(prepareRaceAtlas(textures, geometry, false, environment, { roadZones }))
    const warmed = createRaceBitmapAtlas(scene, geometry, false, environment, { roadZones: structuredClone(roadZones) })
    expect(bake).toHaveBeenCalledTimes(2)
    expect(textures.create).toHaveBeenCalledTimes(1)
    expect(createRaceBitmapLayers).toHaveBeenLastCalledWith(geometry, false, environment, 'none', roadZones)

    const edited = createRaceBitmapAtlas(scene, geometry, false, environment, { roadZones: changed })
    expect(bake).toHaveBeenCalledTimes(4)
    expect(textures.create).toHaveBeenCalledTimes(2)
    expect(textures.remove).not.toHaveBeenCalled()
    expect(createRaceBitmapLayers).toHaveBeenLastCalledWith(geometry, false, environment, 'none', changed)
    warmed?.destroy()
    expect(textures.remove).toHaveBeenCalledTimes(1)
    edited?.destroy()
  })

  it.each([
    ['desert', 'desert-strip'],
    ['cityscape', 'city-industrial'],
    ['kids-room', 'kids-bricks'],
  ] as const)('resumes the %s night atlas after reading another copy of the painted track', (environment, kind) => {
    const { scene, textures, geometry } = fixture()
    const roadZones: SceneryZones = [{ x: -2, y: 3, kind, density: 100, seed: 0 }]
    const startup = prepareRaceAtlas(textures, geometry, true, environment, { roadZones })
    expect(startup.next()).toEqual({ value: 1 / 3, done: false })
    startup.return()

    const reopened = createRaceBitmapAtlas(scene, geometry, true, environment, { roadZones: structuredClone(roadZones) })
    expect(reopened).toBeDefined()
    expect(bake).toHaveBeenCalledTimes(2)
    expect(textures.create).toHaveBeenCalledTimes(1)
    reopened?.destroy()
  })

  it('rebuilds for a different environment or route even when the same spectator cells are saved in both', () => {
    const { scene, textures, geometry } = fixture()
    const roadZones: SceneryZones = [{ x: 1, y: -2, kind: 'spectators', density: 80, seed: 7 }]
    Array.from(prepareRaceAtlas(textures, geometry, false, 'cityscape', { roadZones }))
    const room = createRaceBitmapAtlas(scene, geometry, false, 'kids-room', { roadZones: structuredClone(roadZones) })
    expect(textures.create).toHaveBeenCalledTimes(2)
    expect(textures.remove).toHaveBeenCalledOnce()
    room?.destroy()

    const otherRoute = createRaceBitmapAtlas(scene, { ...geometry }, false, 'kids-room', { roadZones: structuredClone(roadZones) })
    expect(textures.create).toHaveBeenCalledTimes(3)
    expect(textures.remove).toHaveBeenCalledTimes(2)
    otherRoute?.destroy()
  })

  it('reuses a completed Strip atlas after other Desert edits and releases it after a Strip edit', () => {
    const { scene, textures, geometry } = fixture()
    const strip: SceneryZones = [{ x: -2, y: 3, kind: 'desert-strip', density: 100, seed: 0 }]
    const startupZones: SceneryZones = [...strip, { x: 0, y: 3, kind: 'desert-oasis', density: 100, seed: 0 }]
    Array.from(prepareRaceAtlas(textures, geometry, true, 'desert', { roadZones: startupZones }))

    const warmed = createRaceBitmapAtlas(scene, geometry, true, 'desert', { roadZones: structuredClone(strip) })
    expect(textures.create).toHaveBeenCalledTimes(1)

    const movedStrip = strip.map(cell => ({ ...cell, x: cell.x - 1 }))
    const edited = createRaceBitmapAtlas(scene, geometry, true, 'desert', { roadZones: movedStrip })
    expect(textures.create).toHaveBeenCalledTimes(2)
    expect(textures.remove).not.toHaveBeenCalled()
    expect(createRaceBitmapLayers).toHaveBeenLastCalledWith(geometry, true, 'desert', 'none', movedStrip)
    warmed?.destroy()
    expect(textures.remove).toHaveBeenCalledOnce()
    edited?.destroy()
    expect(textures.remove).toHaveBeenCalledOnce()
  })

  it('reuses a Meadow atlas for unrelated brush edits and retires it when a verge moves', () => {
    const { scene, textures, geometry } = fixture()
    const fields: SceneryZones = (['pasture', 'orchard', 'small-town'] as const)
      .map((kind, x) => ({ x, y: 3, kind, density: 100, seed: 0 }))
    const forest = { x: 5, y: 3, kind: 'forest' as const, density: 100, seed: 0 }
    Array.from(prepareRaceAtlas(textures, geometry, false, 'grass', { roadZones: [...fields, forest] }))
    expect(createRaceBitmapLayers).toHaveBeenLastCalledWith(geometry, false, 'grass', 'none', fields)

    const editedForest = { ...forest, seed: 20 }
    const warmed = createRaceBitmapAtlas(scene, geometry, false, 'grass', { roadZones: [...structuredClone(fields), editedForest] })
    expect(warmed).toBeDefined()
    expect(textures.create).toHaveBeenCalledOnce()
    expect(bake).toHaveBeenCalledTimes(2)

    const movedTown = fields.map(cell => cell.kind === 'small-town' ? { ...cell, y: cell.y + 1 } : cell)
    const edited = createRaceBitmapAtlas(scene, geometry, false, 'grass', { roadZones: movedTown })
    expect(edited).toBeDefined()
    expect(createRaceBitmapLayers).toHaveBeenLastCalledWith(geometry, false, 'grass', 'none', movedTown)
    expect(textures.create).toHaveBeenCalledTimes(2)
    expect(bake).toHaveBeenCalledTimes(4)
    expect(textures.remove).not.toHaveBeenCalled()
    warmed?.destroy()
    expect(textures.remove).toHaveBeenCalledOnce()
    edited?.destroy()
  })

  it('releases a failed upload and retries without keeping a corrupt atlas', () => {
    const { scene, textures, geometry } = fixture()
    textures.addSpriteSheet.mockImplementationOnce(() => { throw new Error('upload failed') })
    expect(() => Array.from(prepareRaceAtlas(textures as never, geometry, false, 'grass'))).toThrow('upload failed')
    expect(textures.remove).toHaveBeenCalledTimes(1)
    expect(createRaceBitmapAtlas(scene, geometry, false, 'grass')).toBeDefined()
    expect(bake).toHaveBeenCalledTimes(4)
  })
})
