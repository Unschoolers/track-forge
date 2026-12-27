import { registerAtlasFrames, registerSceneryAtlas, shadeSceneryPixels, snowSceneryTransform } from '@/phaser/rendering/sceneryAtlasTexture'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type Phaser from 'phaser'
import { SCENERY_KINDS_BY_ENVIRONMENT, type SceneryProp } from '@/domain/track/trackEnvironment'
import { getTrackEnvironment } from '@/presentation/environments'
import { buildSceneryRenderPlan } from '@/presentation/environments/sceneryPresentation'
import { SCENERY_ATLASES, SCENERY_SPRITE_SIZE, propSpriteVariants, raceTreeSpriteKind, sceneryPropSpriteKind, treeSpriteKind, type ScenerySpriteKind } from '@/presentation/environments/sceneryBitmapArt'
import { SceneryRenderer } from '@/phaser/rendering/sceneryRenderer'

const bitmap = { width: 512, height: 512 } as HTMLCanvasElement
const bounds = { left: -100, top: -100, right: 100, bottom: 100 }
const samplePositions = Array.from({ length: 64 }, (_, i) => ({ x: -1182.75 + i * 113.25, y: 314.14 + i * 29.8 }))
const treeVariants = {
  summer: ['tree', 'tree-summer-2', 'tree-summer-3', 'tree-summer-4'],
  spring: ['tree-spring', 'tree-spring-2', 'tree-spring-3', 'tree-spring-4'],
  autumn: ['tree-autumn', 'tree-autumn-2', 'tree-autumn-3', 'tree-autumn-4'],
  winter: ['tree-winter', 'tree-winter-2', 'tree-winter-3', 'tree-winter-4'],
} as const

describe('generated scenery artwork', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('bakes an upper-left warm rim and opposing cool crevice while preserving alpha', () => {
    const pixels = new Uint8ClampedArray(12 * 12 * 4)
    for (let y = 3; y < 9; y++) {
      for (let x = 3; x < 9; x++) {
        const index = (y * 12 + x) * 4
        pixels.set([100, 100, 100, 210], index)
      }
    }
    const upperLeft = (4 * 12 + 4) * 4
    const lowerRight = (7 * 12 + 7) * 4
    shadeSceneryPixels(pixels, 12, 12, 12)
    expect(pixels[upperLeft]).toBeGreaterThan(pixels[upperLeft + 2] ?? 0)
    expect(pixels[lowerRight]).toBeLessThan(pixels[lowerRight + 2] ?? 0)
    expect(pixels[upperLeft + 3]).toBe(210)
    expect(pixels[lowerRight + 3]).toBe(210)
  })

  it('maps four distinct frames per prop and tree season to unique eight-column atlas cells', () => {
    const kinds = (['grass', 'desert', 'cityscape', 'kids-room'] as const).flatMap(environment => SCENERY_KINDS_BY_ENVIRONMENT[environment])
    expect(kinds).toHaveLength(18)
    const frames = SCENERY_ATLASES.flatMap(atlas => [...atlas.kinds])
    expect(SCENERY_SPRITE_SIZE).toBe(256)
    expect(SCENERY_ATLASES).toHaveLength(5)
    expect(SCENERY_ATLASES.map(atlas => atlas.columns)).toEqual([8, 8, 8, 8, 8])
    expect(frames).toHaveLength(88)
    expect(new Set(frames).size).toBe(88)
    expect(frames).toEqual([...kinds.flatMap(kind => [kind, `${kind}-2`, `${kind}-3`, `${kind}-4`]), ...Object.values(treeVariants).flat()])
    expect(treeSpriteKind(undefined)).toBe('tree')
    expect(treeSpriteKind('summer')).toBe('tree')
    expect(treeSpriteKind('winter')).toBe('tree-winter')
  })

  it.each(['summer', 'spring', 'autumn', 'winter'] as const)('chooses all four %s shapes consistently, preserving each canonical season frame', season => {
    const trees = samplePositions.map(position => ({ ...position, season }))
    const frames = trees.map(raceTreeSpriteKind)
    expect(new Set(frames)).toEqual(new Set(treeVariants[season]))
    expect([...trees].reverse().map(raceTreeSpriteKind)).toEqual([...frames].reverse())
    expect(trees.slice(14, 24).map(raceTreeSpriteKind)).toEqual(frames.slice(14, 24))
    expect(treeSpriteKind(season)).toBe(treeVariants[season][0])
  })

  it('uses identical implicit and explicit summer appearance', () => {
    expect(samplePositions.map(raceTreeSpriteKind)).toEqual(samplePositions.map(tree => raceTreeSpriteKind({ ...tree, season: 'summer' })))
  })

  it.each(Object.values(SCENERY_KINDS_BY_ENVIRONMENT).flat())('chooses every %s variant independently of traversal order and culling', kind => {
    const props = samplePositions.map(position => ({ ...position, kind }))
    const frames = props.map(sceneryPropSpriteKind)
    const variants = propSpriteVariants(kind)
    expect(variants).toEqual([kind, `${kind}-2`, `${kind}-3`, `${kind}-4`])
    expect(new Set(frames)).toEqual(new Set(variants))
    expect([...props].reverse().map(sceneryPropSpriteKind)).toEqual([...frames].reverse())
    expect(props.slice(14, 24).map(sceneryPropSpriteKind)).toEqual(frames.slice(14, 24))
  })

  it('registers named Phaser frames once per atlas and lighting and releases them on scene shutdown', () => {
    vi.stubGlobal('document', { createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ({
        drawImage: vi.fn(),
        getImageData: (_x: number, _y: number, width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }),
        putImageData: vi.fn(),
      }),
    }) })
    const registered = new Set<string>()
    const add = vi.fn(() => ({}))
    const addCanvas = vi.fn((key: string) => { registered.add(key); return { add } })
    const remove = vi.fn((key: string) => registered.delete(key))
    const once = vi.fn((_event: string, _cleanup: () => void) => undefined)
    const scene = { textures: { exists: (key: string) => registered.has(key), addCanvas, remove }, events: { once } } as unknown as Phaser.Scene
    const definition = SCENERY_ATLASES.find(atlas => atlas.id === 'shared')
    if (!definition) throw new Error('Missing shared tree atlas')
    const atlas = { ...definition, source: { width: 2048, height: 512 } as HTMLCanvasElement }
    const key = registerSceneryAtlas(scene, atlas, false)
    expect(key).toBe('trackforge-scenery-atlas-shared-day')
    expect(add.mock.calls).toEqual(definition.kinds.map((kind, index) => [kind, 0, index % 8 * 256, Math.floor(index / 8) * 256, 256, 256]))
    expect(registerSceneryAtlas(scene, atlas, false)).toBe(key)
    expect(addCanvas).toHaveBeenCalledTimes(1)
    expect(add).toHaveBeenCalledTimes(16)
    const nightKey = registerSceneryAtlas(scene, atlas, true)
    expect(nightKey).not.toBe(key)
    expect(addCanvas).toHaveBeenCalledTimes(2)
    expect(add).toHaveBeenCalledTimes(32)
    expect(once).toHaveBeenCalledWith('shutdown', expect.any(Function))
    for (const [, cleanup] of once.mock.calls) cleanup()
    expect(remove).toHaveBeenCalledTimes(2)
    expect(remove).toHaveBeenCalledWith(key)
    expect(remove).toHaveBeenCalledWith(nightKey)
    expect(registered.size).toBe(0)
  })

  it('registers every snowy artwork using the same frame IDs and stride as daylight without extra textures', () => {
    const definition = SCENERY_ATLASES.find(atlas => atlas.id === 'shared')
    if (!definition) throw new Error('Missing shared tree atlas')
    const add = vi.fn(() => ({}))
    const addCanvas = vi.fn(() => ({ add }))
    const scene = { textures: { addCanvas }, events: { once: vi.fn() } } as unknown as Phaser.Scene
    const atlas = { ...definition, source: { width: 2048, height: 512 } as HTMLCanvasElement }
    registerAtlasFrames(scene, atlas, 'day', 256)
    const daylightFrames = [...add.mock.calls]
    add.mockClear()
    addCanvas.mockClear()
    registerAtlasFrames(scene, atlas, 'snow', 256)
    expect(addCanvas).toHaveBeenCalledOnce()
    expect(add.mock.calls).toEqual(daylightFrames)
    expect(add).toHaveBeenCalledTimes(16)
    expect(add).toHaveBeenCalledWith('tree', 0, 0, 0, 256, 256)
    expect(add).toHaveBeenCalledWith('tree-spring-4', 0, 1792, 0, 256, 256)
    expect(add).toHaveBeenCalledWith('tree-autumn', 0, 0, 256, 256, 256)
    expect(add).toHaveBeenCalledWith('tree-winter-4', 0, 1792, 256, 256, 256)
  })

  it('preserves every prop radius, position, lighting and environment filter', () => {
    const resolve = vi.fn((_kind: ScenerySpriteKind, _night: boolean) => bitmap)
    for (const environment of ['grass', 'desert', 'cityscape', 'kids-room'] as const) {
      const kinds = SCENERY_KINDS_BY_ENVIRONMENT[environment]
      const props = kinds.map(kind => ({ kind, x: 12, y: -17 }))
      const plan = buildSceneryRenderPlan(environment, props, 'night', { bounds, resolveBitmap: resolve })
      expect(plan.sprites).toHaveLength(kinds.length)
      for (const sprite of plan.sprites) {
        const art = getTrackEnvironment(environment).scenery[sprite.kind]
        expect(art).toBeDefined()
        expect(sprite).toMatchObject({ image: bitmap, x: 12, y: -17, size: (art?.radius ?? 0) * 2 })
        expect(sprite.frame).toBe(sceneryPropSpriteKind(sprite))
        expect(resolve).toHaveBeenCalledWith(sprite.frame, true)
      }
    }
    const building: SceneryProp = { kind: 'city-building', x: 0, y: 0 }
    const props: readonly SceneryProp[] = [
      building,
      { kind: 'city-house', x: 1000, y: 0 },
      { kind: 'desert-cactus', x: 0, y: 0 },
    ]
    const plan = buildSceneryRenderPlan('cityscape', props, 'day', { bounds, resolveBitmap: resolve })
    expect(plan.sprites.map(sprite => sprite.kind)).toEqual(['city-building'])
    expect(plan.primitives).toHaveLength(1)
    expect(resolve).toHaveBeenCalledWith(sceneryPropSpriteKind(building), false)
    const fallback = buildSceneryRenderPlan('cityscape', props, 'day', { bounds, resolveBitmap: () => undefined })
    expect(fallback.sprites).toHaveLength(0)
    expect(fallback.primitives.length).toBeGreaterThan(1)
  })

  it('keeps a rotated bitmap visible when its corner crosses the viewport edge', () => {
    const radius = getTrackEnvironment('cityscape').scenery['city-building']?.radius ?? 0
    expect(radius).toBeGreaterThan(0)
    const prop = { kind: 'city-building' as const, x: bounds.right + radius * 1.2, y: 0 }
    expect(buildSceneryRenderPlan('cityscape', [prop], 'day', { bounds, resolveBitmap: () => bitmap }).sprites).toHaveLength(0)
    expect(buildSceneryRenderPlan('cityscape', [{ ...prop, rotation: 45 }], 'day', { bounds, resolveBitmap: () => bitmap }).sprites).toHaveLength(1)
  })

  it('reuses sprite objects and textures during drag and releases deleted props', () => {
    const registered = new Set<string>()
    const sprite = {
      setDepth: vi.fn().mockReturnThis(),
      setTexture: vi.fn().mockReturnThis(),
      setPosition: vi.fn().mockReturnThis(),
      setDisplaySize: vi.fn().mockReturnThis(),
      setRotation: vi.fn().mockReturnThis(),
      destroy: vi.fn(),
    }
    const scene = {
      textures: {
        exists: vi.fn((key: string) => registered.has(key)),
        addCanvas: vi.fn((key: string) => { registered.add(key); return {} }),
      },
      add: { image: vi.fn(() => sprite) },
    }
    const graphics = {
      scene, depth: -15, clear: vi.fn(), fillStyle: vi.fn(), fillEllipse: vi.fn(),
      beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(), fillPath: vi.fn(),
      save: vi.fn(), restore: vi.fn(), translateCanvas: vi.fn(), rotateCanvas: vi.fn(),
    }
    const renderer = new SceneryRenderer(graphics as unknown as Phaser.GameObjects.Graphics, () => bitmap)
    const view = { centerX: 0, centerY: 0, width: 100, height: 100, zoom: 1, rotation: 0 }
    const original = { kind: 'city-building' as const, x: 0, y: 0, rotation: 90, scale: 1.25 }
    const props = [original]
    const frame = sceneryPropSpriteKind(original)
    const moved = Array.from({ length: 40 }, (_, i) => ({ ...original, x: i + 1, y: i + 1 }))
      .find(prop => sceneryPropSpriteKind(prop) !== frame)
    if (!moved) throw new Error('Missing placement with different appearance')
    renderer.render(view, 'cityscape', props, false)
    expect(scene.add.image).toHaveBeenCalledTimes(1)
    expect(sprite.setRotation).toHaveBeenLastCalledWith(Math.PI / 2)
    const radius = getTrackEnvironment('cityscape').scenery['city-building']?.radius ?? 0
    expect(sprite.setDisplaySize).toHaveBeenLastCalledWith(radius * 2 * 1.25, radius * 2 * 1.25)
    expect(scene.textures.addCanvas).toHaveBeenCalledTimes(1)
    renderer.render(view, 'cityscape', props, false, { index: 0, position: { x: 0, y: 0 }, rotation: 45 })
    expect(sprite.setRotation).toHaveBeenLastCalledWith(Math.PI / 4)
    renderer.render(view, 'cityscape', props, false)
    expect(sprite.setRotation).toHaveBeenLastCalledWith(Math.PI / 2)
    renderer.render(view, 'cityscape', props, false, { index: 0, position: moved })
    expect(scene.add.image).toHaveBeenCalledTimes(1)
    expect(scene.textures.addCanvas).toHaveBeenCalledTimes(1)
    expect(sprite.setPosition).toHaveBeenLastCalledWith(moved.x, moved.y)
    expect(sprite.setTexture).toHaveBeenLastCalledWith(`trackforge-scenery-${frame}-day`)
    renderer.render(view, 'cityscape', props, true)
    expect(scene.textures.addCanvas).toHaveBeenCalledTimes(2)
    expect(sprite.setTexture).toHaveBeenLastCalledWith(`trackforge-scenery-${frame}-night`)
    renderer.render(view, 'cityscape', [], true)
    expect(sprite.destroy).toHaveBeenCalledTimes(1)
    renderer.render(view, 'cityscape', props, true)
    expect(scene.textures.addCanvas).toHaveBeenCalledTimes(2)
    renderer.render(view, 'cityscape', [moved], true)
    expect(sprite.setTexture).toHaveBeenLastCalledWith(`trackforge-scenery-${sceneryPropSpriteKind(moved)}-night`)
    expect(scene.textures.addCanvas).toHaveBeenCalledTimes(3)
    renderer.destroy()
    expect(sprite.destroy).toHaveBeenCalledTimes(2)
  })
})

it('routes only building bodies above ground vehicles, keeping contact shadows and small props below', () => {
  const props: readonly SceneryProp[] = [
    { kind: 'city-building', x: 0, y: 0 },
    { kind: 'city-house', x: 0, y: 0 },
    { kind: 'city-trash-bin', x: 0, y: 0 },
  ]
  const isBuilding = (kind: SceneryProp['kind']) => kind === 'city-building' || kind === 'city-house'
  const split = buildSceneryRenderPlan('cityscape', props, 'day', { bounds, resolveBitmap: () => undefined, isForeground: isBuilding })
  const original = buildSceneryRenderPlan('cityscape', props, 'day', { bounds, resolveBitmap: () => undefined })
  expect(split.foregroundPrimitives.length).toBeGreaterThan(0)
  expect(split.primitives.filter(shape => shape.kind === 'ellipse')).toHaveLength(3)
  expect(split.primitives.length + split.foregroundPrimitives.length).toBe(original.primitives.length)
  expect(original.foregroundPrimitives).toEqual([])
  const bitmapPlan = buildSceneryRenderPlan('cityscape', props, 'night', { bounds, resolveBitmap: () => bitmap, isForeground: isBuilding })
  expect(bitmapPlan.primitives).toHaveLength(3)
  expect(bitmapPlan.foregroundPrimitives).toEqual([])
  const sprites = props.map(() => ({
    depth: 0, setDepth: vi.fn().mockReturnThis(), setTexture: vi.fn().mockReturnThis(),
    setPosition: vi.fn().mockReturnThis(), setDisplaySize: vi.fn().mockReturnThis(),
    setRotation: vi.fn().mockReturnThis(), destroy: vi.fn(),
  }))
  const image = vi.fn()
  for (const sprite of sprites) image.mockReturnValueOnce(sprite)
  const scene = { add: { image }, textures: { exists: () => true } }
  const graphics = (depth: number) => ({
    scene, depth, clear: vi.fn(), fillStyle: vi.fn(), fillEllipse: vi.fn(),
    save: vi.fn(), restore: vi.fn(), translateCanvas: vi.fn(), rotateCanvas: vi.fn(),
  })
  const renderer = new SceneryRenderer(graphics(1) as unknown as Phaser.GameObjects.Graphics,
    () => bitmap, graphics(8) as unknown as Phaser.GameObjects.Graphics)
  renderer.render({ centerX: 0, centerY: 0, width: 100, height: 100, zoom: 1, rotation: 0 }, 'cityscape', props, false)
  expect(sprites[0]?.setDepth).toHaveBeenCalledWith(8.01)
  expect(sprites[1]?.setDepth).toHaveBeenCalledWith(8.01)
  expect(sprites[2]?.setDepth).toHaveBeenCalledWith(1.01)
  renderer.destroy()
})

describe('snow deposit variation', () => {
  it('varies rotation, local offset and opacity of the deposit without changing the object transform', () => {
    const indices = Array.from({ length: 88 }, (_, index) => index)
    const transforms = indices.map(snowSceneryTransform)
    expect(new Set(transforms.map(transform => transform.angle)).size).toBe(88)
    expect(new Set(transforms.map(transform => transform.opacity)).size).toBe(88)
    for (const transform of transforms) {
      expect(Math.abs(transform.offsetX)).toBeLessThanOrEqual(.13)
      expect(Math.abs(transform.offsetY)).toBeLessThanOrEqual(.13)
      expect(transform.opacity).toBeGreaterThanOrEqual(.64)
      expect(transform.opacity).toBeLessThanOrEqual(1)
      expect(transform.angle).toBeGreaterThanOrEqual(0)
      expect(transform.angle).toBeLessThan(Math.PI * 2)
    }
    expect([...indices].reverse().map(snowSceneryTransform)).toEqual([...transforms].reverse())
  })
})
