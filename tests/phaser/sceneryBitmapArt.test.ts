// @vitest-environment jsdom
import { registerAtlasFrames, registerSceneryAtlas, snowSceneryTransform } from '@/phaser/rendering/sceneryAtlasTexture'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Phaser from 'phaser'
import { SCENERY_VARIANTS } from '@/domain/track/sceneryTransform'
import { TREE_SEASONS } from '@/domain/track/treeSeason'
import { SCENERY_KINDS_BY_ENVIRONMENT, type SceneryProp } from '@/domain/track/trackEnvironment'
import { getTrackEnvironment } from '@/presentation/environments'
import { buildSceneryRenderPlan } from '@/presentation/environments/sceneryPresentation'
import { SCENERY_ATLASES, SCENERY_SPRITE_SIZE, propSpriteVariants, raceTreeSpriteKind, sceneryPropSpriteKind, treeSpriteKind, type ScenerySpriteKind } from '@/presentation/environments/sceneryBitmapArt'
import * as sceneryBitmapArt from '@/presentation/environments/sceneryBitmapArt'
import * as atlasTexture from '@/phaser/rendering/sceneryAtlasTexture'
import * as shadowAtlas from '@/phaser/rendering/sceneryShadowAtlas'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'
import { isTallProp } from '@/phaser/rendering/sceneryHeight'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { TerrainElevation } from '@/phaser/rendering/terrainElevation'
import { SceneryRenderer } from '@/phaser/rendering/sceneryRenderer'

// Headless Phaser boundary. Keep image allocation and texture registration observable.
vi.mock('phaser', () => ({
  default: {
    Scene: class {
      add = {
        graphics: () => ({
          scene: this, depth: 0,
          clear: vi.fn(), fillStyle: vi.fn(), fillEllipse: vi.fn(),
          beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(), fillPath: vi.fn(),
          save: vi.fn(), restore: vi.fn(), translateCanvas: vi.fn(), rotateCanvas: vi.fn(),
        }),
      }
    },
  },
}))

const bitmap = { width: 512, height: 512 } as HTMLCanvasElement
const bounds = { left: -100, top: -100, right: 100, bottom: 100 }
const samplePositions = Array.from({ length: 64 }, (_, i) => ({ x: -1182.75 + i * 113.25, y: 314.14 + i * 29.8 }))
const treeVariants = {
  summer: ['tree', 'tree-summer-2', 'tree-summer-3', 'tree-summer-4'],
  spring: ['tree-spring', 'tree-spring-2', 'tree-spring-3', 'tree-spring-4'],
  autumn: ['tree-autumn', 'tree-autumn-2', 'tree-autumn-3', 'tree-autumn-4'],
  winter: ['tree-winter', 'tree-winter-2', 'tree-winter-3', 'tree-winter-4'],
} as const

function pooledImage() {
  return {
    setDepth: vi.fn().mockReturnThis(), setTexture: vi.fn().mockReturnThis(),
    setPosition: vi.fn().mockReturnThis(), setDisplaySize: vi.fn().mockReturnThis(),
    setRotation: vi.fn().mockReturnThis(), setFlipX: vi.fn().mockReturnThis(),
    setAlpha: vi.fn().mockReturnThis(), destroy: vi.fn(),
  }
}

describe('generated scenery artwork', () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

  it('uploads the shipped daylight image directly without a canvas readback', () => {
    const definition = SCENERY_ATLASES.find(atlas => atlas.id === 'shared')
    if (!definition) throw new Error('Missing tree sheet')
    const source = document.createElement('img')
    const addImage = vi.fn(() => ({ add: vi.fn(() => ({})) }))
    const scene = Object.assign(new Phaser.Scene(), {
      textures: { exists: () => false, addImage }, events: { once: vi.fn() },
    })
    registerSceneryAtlas(scene, { ...definition, source }, false)
    expect(addImage).toHaveBeenCalledExactlyOnceWith('trackforge-scenery-atlas-shared-day', source)
  })

  it('maps four distinct frames per prop and tree season to unique atlas cells', () => {
    const kinds = (['grass', 'desert', 'cityscape', 'kids-room'] as const).flatMap(environment => SCENERY_KINDS_BY_ENVIRONMENT[environment])
    expect(kinds).toHaveLength(18)
    const frames = SCENERY_ATLASES.flatMap(atlas => [...atlas.kinds])
    expect(SCENERY_SPRITE_SIZE).toBe(256)
    expect(SCENERY_ATLASES.map(atlas => atlas.columns)).toEqual([8, 8, 8, 8, 8])
    expect(new Set(frames).size).toBe(frames.length)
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

  it.each(SCENERY_VARIANTS)('pins variation %i across positions for every prop and season', variant => {
    for (const position of samplePositions.slice(0, 8)) {
      for (const kind of Object.values(SCENERY_KINDS_BY_ENVIRONMENT).flat()) {
        expect(sceneryPropSpriteKind({ kind, ...position, variant })).toBe(propSpriteVariants(kind)[variant - 1])
      }
      for (const season of TREE_SEASONS) {
        expect(raceTreeSpriteKind({ ...position, variant, season })).toBe(treeVariants[season][variant - 1])
      }
    }
  })

  it('keeps the random crayon drag preview on its original frame while rotating it in the world', () => {
    const prop = { kind: 'kids-crayons' as const, x: 0, y: 0, rotation: 120 }
    const plan = buildSceneryRenderPlan('kids-room', [prop], 'day', {
      bounds, resolveBitmap: () => bitmap, appearanceFor: () => 'kids-crayons-4',
    })
    expect(plan.sprites[0]).toMatchObject({ frame: 'kids-crayons-4', upright: false, mirrored: false, rotation: 2 * Math.PI / 3 })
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
    const registered = new Set<string>()
    const add = vi.fn(() => ({}))
    const addCanvas = vi.fn((key: string) => { registered.add(key); return { add } })
    const remove = vi.fn((key: string) => registered.delete(key))
    const once = vi.fn((_event: string, _cleanup: () => void) => undefined)
    const scene = Object.assign(new Phaser.Scene(), { textures: { exists: (key: string) => registered.has(key), addCanvas, remove }, events: { once } })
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
    const scene = Object.assign(new Phaser.Scene(), { textures: { addCanvas }, events: { once: vi.fn() } })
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
    const radius = getTrackEnvironment('desert').scenery['desert-boulder']?.radius ?? 0
    expect(radius).toBeGreaterThan(0)
    const prop = { kind: 'desert-boulder' as const, x: bounds.right + radius * 1.2, y: 0 }
    expect(buildSceneryRenderPlan('desert', [prop], 'day', { bounds, resolveBitmap: () => bitmap }).sprites).toHaveLength(0)
    expect(buildSceneryRenderPlan('desert', [{ ...prop, rotation: 45 }], 'day', { bounds, resolveBitmap: () => bitmap }).sprites).toHaveLength(1)
  })

  it('culls flip-only desert artwork at its world-aligned extent', () => {
    const radius = getTrackEnvironment('desert').scenery['desert-cactus']?.radius ?? 0
    expect(radius).toBeGreaterThan(0)
    const prop = { kind: 'desert-cactus' as const, x: bounds.right + radius * .98, y: 0, rotation: 180 }
    const outside = { ...prop, x: bounds.right + radius * 1.02 }
    const plan = buildSceneryRenderPlan('desert', [prop, outside], 'day', { bounds, resolveBitmap: () => bitmap })
    expect(plan.sprites).toHaveLength(1)
    expect(plan.sprites[0]).toMatchObject({ x: prop.x, upright: true, rotation: 0, mirrored: true })
  })

  it.each([['cityscape', 'city-house'], ['kids-room', 'kids-blocks']] as const)(
    'keeps the %s prop and its shadow quads world-aligned while the camera turns', (environment, kind) => {
      const atlas = SCENERY_ATLASES.find(item => item.id === environment)
      if (!atlas) throw new Error('Missing prop atlas')
      const frameName = `${kind}-2`
      vi.spyOn(sceneryBitmapArt, 'getSceneryAtlas').mockReturnValue({ ...atlas, source: bitmap })
      const register = vi.spyOn(atlasTexture, 'registerSceneryFrame').mockImplementation((_scene, frame) => ({ key: 'city', frame }))
      const shadows = vi.spyOn(shadowAtlas, 'registerShadowAtlas').mockReturnValue('mask')
      const scene = new Phaser.Scene()
      const sprites = [pooledImage(), pooledImage(), pooledImage()]
      const image = vi.fn()
      for (const sprite of sprites) image.mockReturnValueOnce(sprite)
      Object.assign(scene.add, { image })
      const ground = Object.assign(scene.add.graphics(), { depth: WORLD_RENDER_DEPTH.environmentScenery })
      const foreground = Object.assign(scene.add.graphics(), { depth: WORLD_RENDER_DEPTH.tallScenery })
      const renderer = new SceneryRenderer(ground, undefined, foreground)
      const view = { centerX: 0, centerY: 0, width: 100, height: 100, zoom: 1, rotation: 0 }
      const props: readonly SceneryProp[] = [{ kind, x: 0, y: 0, variant: 2, facing: 'west', rotation: 30 }]
      renderer.render(view, environment, props, false)
      expect(register.mock.calls.map(call => call[1])).toEqual([frameName])
      expect(shadows).toHaveBeenCalledTimes(1)
      expect(sprites[0]?.setDepth).toHaveBeenCalledExactlyOnceWith(ground.depth)
      expect(sprites[1]?.setDepth).toHaveBeenCalledExactlyOnceWith(ground.depth)
      expect(sprites[2]?.setDepth).toHaveBeenCalledExactlyOnceWith(foreground.depth + .01)
      renderer.render({ ...view, rotation: -Math.PI / 2 }, environment, props, false)
      expect(image).toHaveBeenCalledTimes(3)
      expect(register).toHaveBeenCalledTimes(1)
      for (const sprite of sprites) {
        expect(sprite.setTexture.mock.calls.at(-1)?.[1]).toBe(frameName)
        expect(sprite.setFlipX).toHaveBeenLastCalledWith(false)
        expect(sprite.setRotation).toHaveBeenCalledExactlyOnceWith(2 * Math.PI / 3)
      }
    },
  )

  it('skips offscreen Kids’ Room and Cityscape props when the camera turns', () => {
    const scene = new Phaser.Scene()
    const renderer = new SceneryRenderer(scene.add.graphics(), undefined, scene.add.graphics())
    const register = vi.spyOn(atlasTexture, 'registerSceneryFrame').mockImplementation((_scene, frame) => ({ key: 'test', frame }))
    vi.spyOn(sceneryBitmapArt, 'getSceneryAtlas').mockImplementation(frame => ({ ...sceneryBitmapArt.sceneryAtlasCell(frame).atlas, source: bitmap }))
    const view = { centerX: 0, centerY: 0, width: 100, height: 100, zoom: 1, rotation: 0 }
    const distant = { x: 5000, y: 5000, facing: 'west' } as const
    const props: readonly SceneryProp[] = [
      { ...distant, kind: 'city-house' }, { ...distant, kind: 'city-bus-stop' }, { ...distant, kind: 'city-bus-stop' },
      { kind: 'city-building', x: 5000, y: 5000 },
    ]
    renderer.render(view, 'cityscape', props, true)
    renderer.render({ ...view, rotation: Math.PI }, 'cityscape', props, true)
    expect(register).not.toHaveBeenCalled()
    const toys = [{ ...distant, kind: 'kids-teddy' }, { ...distant, kind: 'kids-dinosaur' }] as const
    renderer.render(view, 'kids-room', toys, true)
    renderer.render({ ...view, rotation: Math.PI }, 'kids-room', toys, true)
    expect(register).not.toHaveBeenCalled()
  })

  it.each(['desert-cactus', 'desert-rock-spire'] as const)('roots %s and both shadows through turns and pool reuse', kind => {
    const atlas = SCENERY_ATLASES.find(item => item.id === 'desert')
    if (!atlas) throw new Error('Missing desert atlas')
    vi.spyOn(sceneryBitmapArt, 'getSceneryAtlas').mockReturnValue({ ...atlas, source: bitmap })
    vi.spyOn(atlasTexture, 'registerSceneryFrame').mockImplementation((_scene, frame) => ({ key: 'scenery', frame }))
    vi.spyOn(shadowAtlas, 'registerShadowAtlas').mockReturnValue('shadow')
    const upright = [pooledImage(), pooledImage(), pooledImage()] as const
    const flat = [pooledImage(), pooledImage(), pooledImage()] as const
    const image = vi.fn()
    for (const sprite of [upright[0], upright[1], flat[0], flat[1], upright[2], flat[2]]) image.mockReturnValueOnce(sprite)
    const scene = new Phaser.Scene()
    Object.assign(scene.add, { image })
    const graphics = scene.add.graphics()
    const renderer = new SceneryRenderer(graphics)
    const view = { centerX: 0, centerY: 0, width: 100, height: 100, zoom: 1, rotation: 0 }
    const rooted = { kind, x: 0, y: 0, rotation: 180 }
    const boulder = { kind: 'desert-boulder' as const, x: 100, y: 0, rotation: 45 }
    const props = [rooted, boulder]
    renderer.render(view, 'desert', props, false)
    renderer.render({ ...view, rotation: .4 }, 'desert', props, false)
    renderer.render({ ...view, rotation: .4 }, 'desert', props, false)
    expect(graphics.clear).toHaveBeenCalledTimes(1)
    expect(image).toHaveBeenCalledTimes(6)
    for (const sprite of upright) {
      expect(sprite.setRotation.mock.calls).toEqual([[0]])
      expect(sprite.setFlipX.mock.calls).toEqual([[true]])
    }
    for (const sprite of flat) {
      expect(sprite.setRotation.mock.calls).toEqual([[Math.PI / 4]])
      expect(sprite.setFlipX.mock.calls).toEqual([[false]])
    }

    const replacements = [{ ...boulder, x: 0, rotation: 120 }, boulder]
    renderer.render(view, 'desert', replacements, false)
    renderer.render({ ...view, rotation: -.5 }, 'desert', replacements, false)
    expect(graphics.clear).toHaveBeenCalledTimes(2)
    expect(image).toHaveBeenCalledTimes(6)
    for (const sprite of upright) {
      expect(sprite.setRotation.mock.calls).toEqual([[0], [2 * Math.PI / 3]])
      expect(sprite.setFlipX.mock.calls).toEqual([[true], [false]])
      expect(sprite.destroy).not.toHaveBeenCalled()
    }

    const nightProps = [rooted]
    renderer.render(view, 'desert', nightProps, true)
    renderer.render({ ...view, rotation: -.5 }, 'desert', nightProps, true)
    const [cast, contact, body] = upright
    expect(cast.destroy).toHaveBeenCalledOnce()
    expect(contact.destroy).toHaveBeenCalledOnce()
    expect(cast.setRotation).toHaveBeenCalledTimes(2)
    expect(contact.setRotation).toHaveBeenCalledTimes(2)
    expect(body.setRotation.mock.calls).toEqual([[0], [2 * Math.PI / 3], [0]])
    expect(body.setFlipX).toHaveBeenLastCalledWith(true)
    expect(graphics.clear).toHaveBeenCalledTimes(3)
    expect(graphics.fillEllipse).toHaveBeenCalledOnce()
  })

  it('reuses sprite objects and textures during drag and releases deleted props', () => {
    const registered = new Set<string>()
    const sprite = pooledImage()
    const scene = new Phaser.Scene()
    Object.assign(scene.add, { image: vi.fn(() => sprite) })
    Object.assign(scene, { textures: {
      exists: vi.fn((key: string) => registered.has(key)),
      addCanvas: vi.fn((key: string) => { registered.add(key); return {} }),
    } })
    const renderer = new SceneryRenderer(scene.add.graphics(), () => bitmap)
    const view = { centerX: 0, centerY: 0, width: 100, height: 100, zoom: 1, rotation: 0 }
    const original = { kind: 'desert-boulder' as const, x: 0, y: 0, rotation: 90, scale: 1.25 }
    const props = [original]
    const frame = sceneryPropSpriteKind(original)
    const moved = Array.from({ length: 40 }, (_, i) => ({ ...original, x: i + 1, y: i + 1 }))
      .find(prop => sceneryPropSpriteKind(prop) !== frame)
    if (!moved) throw new Error('Missing placement with different appearance')
    renderer.render(view, 'desert', props, false)
    expect(scene.add.image).toHaveBeenCalledTimes(1)
    expect(sprite.setRotation).toHaveBeenLastCalledWith(Math.PI / 2)
    const radius = getTrackEnvironment('desert').scenery['desert-boulder']?.radius ?? 0
    expect(sprite.setDisplaySize).toHaveBeenLastCalledWith(radius * 2 * 1.25, radius * 2 * 1.25)
    expect(scene.textures.addCanvas).toHaveBeenCalledTimes(1)
    renderer.render(view, 'desert', props, false, { index: 0, position: { x: 0, y: 0 }, rotation: 45 })
    expect(sprite.setRotation).toHaveBeenLastCalledWith(Math.PI / 4)
    renderer.render(view, 'desert', props, false)
    expect(sprite.setRotation).toHaveBeenLastCalledWith(Math.PI / 2)
    renderer.render(view, 'desert', props, false, { index: 0, position: moved })
    expect(scene.add.image).toHaveBeenCalledTimes(1)
    expect(scene.textures.addCanvas).toHaveBeenCalledTimes(1)
    expect(sprite.setPosition).toHaveBeenLastCalledWith(moved.x, moved.y)
    expect(sprite.setTexture).toHaveBeenLastCalledWith(`trackforge-scenery-${frame}-day`)
    renderer.render(view, 'desert', props, true)
    expect(scene.textures.addCanvas).toHaveBeenCalledTimes(2)
    expect(sprite.setTexture).toHaveBeenLastCalledWith(`trackforge-scenery-${frame}-night`)
    renderer.render(view, 'desert', [], true)
    expect(sprite.destroy).toHaveBeenCalledTimes(1)
    renderer.render(view, 'desert', props, true)
    expect(scene.textures.addCanvas).toHaveBeenCalledTimes(2)
    renderer.render(view, 'desert', [moved], true)
    expect(sprite.setTexture).toHaveBeenLastCalledWith(`trackforge-scenery-${sceneryPropSpriteKind(moved)}-night`)
    expect(scene.textures.addCanvas).toHaveBeenCalledTimes(3)
    renderer.destroy()
    expect(sprite.destroy).toHaveBeenCalledTimes(2)
  })
})

it('routes building bodies above ground vehicles, keeping contact shadows and small props below', () => {
  const props: readonly SceneryProp[] = [
    { kind: 'city-building', x: 0, y: 0 },
    { kind: 'city-house', x: 0, y: 0 },
    { kind: 'city-trash-bin', x: 0, y: 0 },
  ]
  const split = buildSceneryRenderPlan('cityscape', props, 'day', { bounds, resolveBitmap: () => undefined, isForeground: isTallProp })
  const original = buildSceneryRenderPlan('cityscape', props, 'day', { bounds, resolveBitmap: () => undefined })
  expect(split.foregroundPrimitives.length).toBeGreaterThan(0)
  expect(split.primitives.filter(shape => shape.kind === 'ellipse')).toHaveLength(3)
  expect(split.primitives.length + split.foregroundPrimitives.length).toBe(original.primitives.length)
  expect(original.foregroundPrimitives).toEqual([])
  const bitmapPlan = buildSceneryRenderPlan('cityscape', props, 'night', { bounds, resolveBitmap: () => bitmap, isForeground: isTallProp })
  expect(bitmapPlan.primitives.filter(shape => shape.color === 0x141a19)).toHaveLength(3)
  expect(bitmapPlan.primitives).toHaveLength(11)
  expect(bitmapPlan.foregroundPrimitives).toEqual([])
  const sprites = props.map(() => ({ depth: 0, ...pooledImage() }))
  const image = vi.fn()
  for (const sprite of sprites) image.mockReturnValueOnce(sprite)
  const scene = new Phaser.Scene()
  Object.assign(scene.add, { image })
  Object.assign(scene, { textures: { exists: () => true } })
  const graphics = (depth: number) => Object.assign(scene.add.graphics(), { depth })
  const renderer = new SceneryRenderer(graphics(1), () => bitmap, graphics(8))
  renderer.render({ centerX: 0, centerY: 0, width: 100, height: 100, zoom: 1, rotation: 0 }, 'cityscape', props, false)
  expect(sprites[0]?.setDepth).toHaveBeenCalledWith(8.01)
  expect(sprites[1]?.setDepth).toHaveBeenCalledWith(8.01)
  expect(sprites[2]?.setDepth).toHaveBeenCalledWith(1.01)
  renderer.destroy()
})

it.each([
  ['grass', 'grass-boulder', 'grass-shrub'],
  ['grass', 'grass-boulder', 'grass-log'],
  ['grass', 'grass-boulder', 'grass-wildflowers'],
  ['cityscape', 'city-bus-stop', 'city-trash-bin'],
  ['desert', 'desert-cactus', 'desert-rock-cluster'],
  ['desert', 'desert-boulder', 'desert-rock-cluster'],
  ['desert', 'desert-rock-spire', 'desert-rock-cluster'],
  ['kids-room', 'kids-teddy', 'kids-book'],
  ['kids-room', 'kids-dinosaur', 'kids-crayons'],
  ['kids-room', 'kids-top', 'kids-book'],
] as const)('resets pooled %s sprite depth between %s and %s', (environment, tall, low) => {
  const scene = new Phaser.Scene()
  const sprite = pooledImage()
  const image = vi.fn(() => sprite)
  Object.assign(scene.add, { image })
  Object.assign(scene, { textures: { exists: () => true } })
  const graphics = (depth: number) => Object.assign(scene.add.graphics(), { depth })
  const renderer = new SceneryRenderer(graphics(WORLD_RENDER_DEPTH.environmentScenery), () => bitmap, graphics(WORLD_RENDER_DEPTH.tallScenery))
  const view = { centerX: 0, centerY: 0, width: 100, height: 100, zoom: 1, rotation: 0 }
  for (const kind of [tall, low, tall]) {
    renderer.render(view, environment, [{ kind, x: 0, y: 0 }], false)
    const layer = kind === tall ? WORLD_RENDER_DEPTH.tallScenery : WORLD_RENDER_DEPTH.environmentScenery
    expect(sprite.setDepth).toHaveBeenLastCalledWith(layer + .01)
  }
  expect(image).toHaveBeenCalledOnce()
  renderer.destroy()
})

it('draws the vector shelter above cars but leaves its night light and contact shadow on the ground', () => {
  const scene = new Phaser.Scene()
  const ground = scene.add.graphics()
  const foreground = scene.add.graphics()
  const renderer = new SceneryRenderer(ground, () => undefined, foreground)
  const view = { centerX: 0, centerY: 0, width: 100, height: 100, zoom: 1, rotation: 0 }
  renderer.render(view, 'cityscape', [{ kind: 'city-bus-stop', x: 0, y: 0 }], true)
  expect(ground.fillEllipse).toHaveBeenCalledTimes(5)
  expect(ground.fillPath).not.toHaveBeenCalled()
  expect(foreground.fillPath).toHaveBeenCalled()
  expect(foreground.fillEllipse).not.toHaveBeenCalled()
  renderer.destroy()
})

describe('snow deposit variation', () => {
  it('varies rotation, local offset and opacity of the deposit without changing the object transform', () => {
    const indices = Array.from({ length: 96 }, (_, index) => index)
    const transforms = indices.map(snowSceneryTransform)
    expect(new Set(transforms.map(transform => transform.angle)).size).toBe(96)
    expect(new Set(transforms.map(transform => transform.opacity)).size).toBe(96)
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

it('keeps a moving boulder and its night contact through a terrain window change', () => {
  const cells = Array.from({ length: 36 }, (_, i) => ({
    kind: 'hill' as const, level: 2 as const, column: 1 + i % 6, row: 9 + Math.floor(i / 6),
  }))
  const field = new TerrainElevation(buildTrackGeometry({
    routeKind: 'point-to-point', terrain: { cellSize: 32, cells },
    points: [{ x: -300, y: 0, surface: 'street' }, { x: 300, y: 0, surface: 'street' }],
  }).path)
  const scene = new Phaser.Scene()
  const sprite = {
    ...pooledImage(), x: 0, y: 0,
    setPosition(x: number, y: number) { this.x = x; this.y = y; return this },
  }
  const contact = { ...pooledImage(), x: 0, y: 0, setSmoothness: vi.fn().mockReturnThis(), setFillStyle: vi.fn() }
  const image = vi.fn(() => sprite)
  const ellipse = vi.fn(() => contact)
  Object.assign(scene.add, { image, ellipse })
  Object.assign(scene, { textures: { exists: () => true } })
  const renderer = new SceneryRenderer(scene.add.graphics(), () => bitmap)
  renderer.elevation = field
  const props = [{ kind: 'grass-boulder', x: 128, y: 384 }] as const
  const view = { centerX: 116, centerY: 384, width: 96, height: 96, zoom: 1, rotation: 0 }
  renderer.render(view, 'grass', props, true)
  expect(sprite.x).toBeGreaterThan(128)
  expect(contact.x).toBeGreaterThan(133)
  renderer.render({ ...view, centerX: 140 }, 'grass', props, true)
  expect(sprite.x).toBeLessThan(128)
  expect(contact.x).toBeLessThan(133)
  // Cross the 256-unit tile boundary including the viewport's overscan.
  renderer.render({ ...view, centerX: 156 }, 'grass', props, true)
  expect(contact.setDisplaySize).toHaveBeenCalledExactlyOnceWith(60, 42)
  expect(contact.setFillStyle).toHaveBeenCalledExactlyOnceWith(0x17241d, .3)
  expect(image).toHaveBeenCalledOnce()
  expect(ellipse).toHaveBeenCalledOnce()
  renderer.destroy()
  expect(contact.destroy).toHaveBeenCalledOnce()
  expect(sprite.destroy).toHaveBeenCalledOnce()
})
