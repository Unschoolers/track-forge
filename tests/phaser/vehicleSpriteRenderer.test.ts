// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'
import type Phaser from 'phaser'
import { CAR_IDS, type CarId } from '@/domain/model'
import { studioSkinId } from '@/domain/progression/vehicleSkinId'
import { racePlayerSkin, VehicleSpriteRenderer } from '@/phaser/rendering/vehicleSpriteRenderer'
import { vehicleBitmapBounds, SEASONAL_VEHICLE_ART } from '@/presentation/vehicleBitmapArt'
import * as vehicleBitmapArt from '@/presentation/vehicleBitmapArt'
import { createGhostVehicleArtwork } from '@/phaser/rendering/ghostVehicleArtwork'
import { finishStyle } from '@/presentation/metallicVehicleFinish'
import { VEHICLE_VISUAL_SCALE } from '@/presentation/vehicleArtwork'
import { canApplyVehicleFinish, createPaintedVehicleBitmap, createVehiclePaintContext } from '@/presentation/vehiclePaintArt'

vi.mock('@/phaser/rendering/ghostVehicleArtwork', () => ({
  createGhostVehicleArtwork: vi.fn(() => document.createElement('canvas')),
}))

vi.mock('@/presentation/vehiclePaintArt', () => ({
  createPaintedVehicleBitmap: vi.fn(() => document.createElement('canvas')),
  createVehiclePaintContext: vi.fn(),
  canApplyVehicleFinish: vi.fn(() => true),
}))

function fakeScene() {
  const keys = new Set<string>()
  class FakeSprite {
    texture: { key: string }
    depth = 0
    x = 0
    y = 0
    rotation = 0
    originX = 0
    originY = 0
    displayWidth = 0
    displayHeight = 0
    visible = true
    frame: { name: string }
    constructor(key: string, frame = '__BASE') { this.texture = { key }; this.frame = { name: frame } }
    setTexture = vi.fn((next: string, frame = '__BASE') => { this.texture.key = next; this.frame.name = frame; return this })
    setFrame = vi.fn((frame: string) => { this.frame.name = frame; return this })
    setAlpha = vi.fn(() => this)
    setLighting = vi.fn(() => this)
    setDepth = vi.fn((depth: number) => { this.depth = depth; return this })
    setOrigin = vi.fn((x: number, y: number) => { this.originX = x; this.originY = y; return this })
    setPosition = vi.fn((x: number, y: number) => { this.x = x; this.y = y; return this })
    setRotation = vi.fn((rotation: number) => { this.rotation = rotation; return this })
    setDisplaySize = vi.fn((width: number, height: number) => {
      this.displayWidth = width; this.displayHeight = height; return this
    })
    setVisible = vi.fn((visible: boolean) => { this.visible = visible; return this })
    width = 0
    height = 0
    setSize = vi.fn((width: number, height: number) => { this.width = width; this.height = height; return this })
    setTextures = vi.fn((keys: string[]) => { this.texture.key = keys[0] ?? ''; return this })
    destroy = vi.fn()
  }
  const images: FakeSprite[] = []
  const shaders: { sprite: FakeSprite; uniforms: () => Record<string, number | number[]> }[] = []
  const addFrame = vi.fn<() => { name: string } | null>(() => ({ name: 'mock' }))
  const scene = {
    textures: {
      exists: (key: string) => keys.has(key),
      addImage: vi.fn((key: string, _image: HTMLImageElement) => { keys.add(key); return {} }),
      addCanvas: vi.fn((key: string, _canvas: HTMLCanvasElement) => { keys.add(key); return { add: addFrame } }),
      remove: vi.fn((key: string) => keys.delete(key)),
    },
    add: {
      shader: vi.fn((config: { setupUniforms: (set: (name: string, value: number | number[]) => void) => void }, _x: number, _y: number, width: number, height: number, keys: string[]) => {
        const sprite = new FakeSprite(keys[0] ?? ''); sprite.setSize(width, height)
        shaders.push({ sprite, uniforms: () => { const values: Record<string, number | number[]> = {}; config.setupUniforms((name, value) => { values[name] = Array.isArray(value) ? [...value] : value }); return values } })
        return sprite
      }),
      image: vi.fn((_x: number, _y: number, key: string, frame?: string) => {
        const sprite = new FakeSprite(key, frame)
        images.push(sprite)
        return sprite
      }),
    },
  }
  return { scene, images, addFrame, shaders }
}

it('uses matching trial art for this race only and preserves the equipped body on return', () => {
  const ownership = Object.freeze({ vintageSkin: 'equipped' as const })
  const trial = studioSkinId('yellow:test', 'a'.repeat(64))
  expect(racePlayerSkin('yellow', ownership, trial)).toBe(trial)
  expect(racePlayerSkin('green', undefined, 'green:monster-truck')).toBe('green:monster-truck')
  expect(racePlayerSkin('yellow', ownership, 'green:monster-truck')).toBe('yellow:vintage')
  expect(racePlayerSkin('yellow', ownership)).toBe('yellow:vintage')
  expect(racePlayerSkin('green', undefined)).toBeUndefined()
})

describe('generated vehicle sprite renderer', () => {
  it('registers four textures once, preserves world scale and orders cars below their overlay and above their shadow', () => {
    const { scene, images } = fakeScene()
    const image = { naturalWidth: 768, naturalHeight: 384 } as HTMLImageElement
    const renderer = new VehicleSpriteRenderer(scene as unknown as Phaser.Scene, () => image)
    expect(scene.textures.addImage).toHaveBeenCalledTimes(4)
    for (const car of CAR_IDS) {
      expect(scene.textures.addImage).toHaveBeenCalledWith(`trackforge-vehicle-${car}`, image)
    }
    expect(scene.textures.addCanvas).not.toHaveBeenCalled()
    renderer.beginFrame()
    const scale = VEHICLE_VISUAL_SCALE
    expect(renderer.draw('blue', 12, 34, { angle: 0.5, scaleX: scale, scaleY: scale, depth: 5 })).toBe(true)
    renderer.draw('red', 12, 34, { angle: 0.5, scaleX: scale, scaleY: scale, depth: 5 })
    renderer.draw('yellow', 50, 60, { angle: 1, scaleX: scale * 1.1, scaleY: scale, depth: 15 })
    renderer.endFrame()
    const [blue, red, yellow] = images
    expect(blue?.setPosition).toHaveBeenCalledWith(12, 34)
    expect(blue?.setRotation).toHaveBeenCalledWith(0.5)
    const bounds = vehicleBitmapBounds('blue')
    expect(blue?.setOrigin).toHaveBeenCalledWith(-bounds.x / bounds.width, 0.5)
    expect(blue?.setDisplaySize).toHaveBeenCalledWith(bounds.width * scale, bounds.height * scale)
    expect(blue?.depth).toBeGreaterThan(4)
    expect(red?.depth).toBeGreaterThan(blue?.depth ?? 0)
    expect(red?.depth).toBeLessThan(5)
    expect(yellow?.depth).toBeGreaterThan(14.8)
    expect(yellow?.depth).toBeLessThan(15)
    const truckBounds = vehicleBitmapBounds('yellow')
    expect(yellow?.setDisplaySize).toHaveBeenCalledWith(truckBounds.width * (scale * 1.1), truckBounds.height * scale)

    renderer.beginFrame()
    renderer.draw('green', 1, 2, { angle: 0, scaleX: scale, scaleY: scale, depth: 5 })
    renderer.endFrame()
    expect(scene.add.image).toHaveBeenCalledTimes(3)
    expect(blue?.texture.key).toBe('trackforge-vehicle-green')
    expect(red?.visible).toBe(false)
    expect(yellow?.visible).toBe(false)
    renderer.destroy()
    for (const sprite of images) expect(sprite.destroy).toHaveBeenCalledOnce()
    new VehicleSpriteRenderer(scene as unknown as Phaser.Scene, () => image)
    expect(scene.textures.addImage).toHaveBeenCalledTimes(4)
    expect(scene.textures.addCanvas).not.toHaveBeenCalled()
  })

  it('keeps dimensions bounded and preserves the forward-facing world length of all four cars', () => {
    const lengths: Record<CarId, number> = { blue: 42, red: 45, green: 36, yellow: 49 }
    for (const car of CAR_IDS) {
      const bounds = vehicleBitmapBounds(car)
      expect(bounds.width).toBe(lengths[car])
      expect(bounds.height).toBeGreaterThan(15)
      expect(bounds.height).toBeLessThan(30)
      expect(bounds.x).toBeLessThan(0)
      expect(bounds.x + bounds.width).toBeGreaterThan(0)
    }
  })

  it('permits isolated pre-boot vector tests without allocating missing textures', () => {
    const { scene } = fakeScene()
    const renderer = new VehicleSpriteRenderer(scene as unknown as Phaser.Scene, () => undefined)
    expect(renderer.draw('blue', 0, 0, { angle: 0, scaleX: 1, scaleY: 1, depth: 5 })).toBe(false)
    expect(scene.add.image).not.toHaveBeenCalled()
    expect(scene.textures.addImage).not.toHaveBeenCalled()
    expect(scene.textures.addCanvas).not.toHaveBeenCalled()
  })
})

it('prepares unique per-racer paint textures at boot, including two different paints for the same model', () => {
  const { scene, images } = fakeScene()
  const image = { naturalWidth: 768, naturalHeight: 384 } as HTMLImageElement
  vi.mocked(createPaintedVehicleBitmap).mockClear()
  const renderer = new VehicleSpriteRenderer(scene as unknown as Phaser.Scene, () => image,
    { blue: { equipped: 'cyan', owned: ['cyan'] } },
    { nearbyPaints: [{ car: 'blue', paint: 'silver' }, { car: 'blue', paint: 'silver' }, { car: 'blue', paint: 'cyan' }] })
  expect(createPaintedVehicleBitmap).toHaveBeenCalledTimes(2)
  for (let frame = 0; frame < 2; frame++) {
    renderer.beginFrame()
    renderer.drawPlayer('blue', 0, 0, { angle: 0, scaleX: 1, scaleY: 1, depth: 5 })
    renderer.drawPaint('blue', 'silver', 1, { y: 0, angle: 0, scaleX: 1, scaleY: 1, depth: 5 })
    renderer.draw('blue', 2, 0, { angle: 0, scaleX: 1, scaleY: 1, depth: 5 })
    renderer.endFrame()
    expect(images.map(sprite => sprite.texture.key)).toEqual([
      'trackforge-player-paint-blue-cyan', 'trackforge-player-paint-blue-silver', 'trackforge-vehicle-blue',
    ])
  }
  expect(createPaintedVehicleBitmap).toHaveBeenCalledTimes(2)
  renderer.destroy()
  expect(scene.textures.remove).toHaveBeenCalledTimes(2)
  expect(scene.textures.remove).toHaveBeenCalledWith('trackforge-player-paint-blue-silver')
})

it('renders the local Nearby player with the host-authoritative shared paint', () => {
  const { scene, images } = fakeScene()
  const image = { naturalWidth: 768, naturalHeight: 384 } as HTMLImageElement
  const renderer = new VehicleSpriteRenderer(scene as unknown as Phaser.Scene, () => image,
    { blue: { equipped: 'cyan', owned: ['cyan'] } },
    { nearbyPaints: [{ car: 'blue', paint: 'gold' }, { car: 'blue', paint: 'silver', local: true }] })

  renderer.beginFrame()
  renderer.drawPlayer('blue', 0, 0, { angle: 0, scaleX: 1, scaleY: 1, depth: 5 })
  renderer.endFrame()

  expect(images[0]?.texture.key).toBe('trackforge-player-paint-blue-silver')
  renderer.destroy()
})


it('uses one shared Vintage texture for the local Yellow player, preserving rival bodies and dimensions', () => {
  const { scene, images } = fakeScene()
  const image = { naturalWidth: 768, naturalHeight: 384 } as HTMLImageElement
  const vintage = { naturalWidth: 256, naturalHeight: 116 } as HTMLImageElement
  const renderer = new VehicleSpriteRenderer(scene as unknown as Phaser.Scene, () => image, undefined, { nearbyPaints: [], skin: { id: 'yellow:vintage', car: 'yellow', bitmap: vintage, bounds: SEASONAL_VEHICLE_ART['yellow:vintage'].bounds() } })
  expect(scene.textures.addImage).toHaveBeenCalledWith('trackforge-vehicle-yellow-vintage', vintage)
  renderer.beginFrame()
  renderer.drawPlayer('yellow', 0, 0, { angle: 0, scaleX: 1, scaleY: 1, depth: 5 })
  renderer.draw('yellow', 1, 0, { angle: 0, scaleX: 1, scaleY: 1, depth: 5 })
  renderer.drawPlayer('blue', 2, 0, { angle: 0, scaleX: 1, scaleY: 1, depth: 5 })
  renderer.endFrame()
  expect(images.map(sprite => sprite.texture.key)).toEqual(['trackforge-vehicle-yellow-vintage', 'trackforge-vehicle-yellow', 'trackforge-vehicle-blue'])
  const bounds = vehicleBitmapBounds('yellow', true)
  expect(images[0]?.setDisplaySize).toHaveBeenCalledWith(bounds.width, bounds.height)
  renderer.destroy()
  expect(scene.textures.remove).not.toHaveBeenCalledWith('trackforge-vehicle-yellow-vintage')
})

it.each([
  ['yellow', 'yellow:vintage', 'blue', 'red', 'vintage'],
  ['green', 'green:monster-truck', 'yellow', 'green', 'green:monster-truck'],
] as const)('pairs %s paint with the right body, owned neon, normal map and trail across local, Nearby and ghost draws',
  (car, id, paint, peerPaint, normal) => {
    const { scene, images } = fakeScene()
    const stock = document.createElement('img')
    const skin = { id, car, bitmap: document.createElement('img'), bounds: SEASONAL_VEHICLE_ART[id].bounds() }
    const effects = { beginFrame: vi.fn(), endFrame: vi.fn(), drawNeon: vi.fn(), drawLegendarySkin: vi.fn(), destroy: vi.fn() }
    const sun = { texture: vi.fn((key: string) => key), apply: vi.fn() }
    const painter = vi.mocked(createPaintedVehicleBitmap).mockClear()
    const ghost = { car, t: 0, x: 10, y: 20, z: 0, angle: 1, structureRunId: null,
      appearance: { paint, skin: id, neonColor: 'orange' as const } }
    const renderer = new VehicleSpriteRenderer(scene as unknown as Phaser.Scene, () => stock,
      { [car]: { owned: [paint], equipped: paint } }, {
        ghost, skin, playerAppearance: { car, paint, skin: id, finish: 'matte', neon: 'cyan' }, sun: sun as never, rarityEffects: effects as never,
        nearbyPaints: [{ car, paint: peerPaint, skin: id }, { car, paint }],
      })
    const pose = { angle: 0, scaleX: 1, scaleY: 1, depth: 5 }
    renderer.beginFrame(.1, true)
    renderer.drawPlayer(car, 0, 0, pose)
    renderer.drawPaint(car, peerPaint, 10, { ...pose, y: 0, skinId: id, neonColor: 'magenta' })
    renderer.drawGhost(ghost, 1, 5)
    renderer.drawPaint(car, paint, 30, { ...pose, y: 0 })
    renderer.endFrame()
    const [local, peer, replay, rival] = images
    expect(painter).toHaveBeenCalledWith(skin.bitmap, { car, paint, skin: id, finish: 'matte' }, expect.any(Object))
    expect(painter).toHaveBeenCalledWith(skin.bitmap, { car, paint: peerPaint, skin: id, finish: 'matte' }, expect.any(Object))
    expect(painter).toHaveBeenCalledWith(stock, { car, paint, skin: undefined, finish: 'matte' }, expect.any(Object))
    expect(replay?.texture.key).toBe(`trackforge-ghost-${id}`)
    expect(replay?.depth).toBeLessThan(local?.depth ?? 0)
    expect(replay?.setLighting).toHaveBeenLastCalledWith(false)
    expect(local?.texture.key).not.toBe(rival?.texture.key)
    expect(local?.texture.key).not.toBe(peer?.texture.key)
    expect(renderer.playerSkinId).toBe(id)
    expect(local?.displayWidth).toBe(skin.bounds.width)
    expect(sun.texture).toHaveBeenCalledWith(local?.texture.key, normal)
    expect(effects.drawLegendarySkin.mock.calls.map(call => call.slice(1))).toEqual([[true, id], [true, id]])
    expect(effects.drawNeon.mock.calls.map(call => call[1])).toEqual(['cyan'])
    expect(replay?.setAlpha).toHaveBeenLastCalledWith(1)
    renderer.beginFrame()
    renderer.drawPlayer(car, 0, 0, pose)
    expect(painter).toHaveBeenCalledTimes(3)
    renderer.destroy()
    for (const sprite of images) expect(scene.textures.exists(sprite.texture.key)).toBe(false)
  })

function mockMetallicArtwork() {
  const mask = document.createElement('canvas')
  mask.width = 768
  mask.height = 384
  vi.mocked(createPaintedVehicleBitmap).mockImplementation((_image, _appearance, options) => {
    options?.onMetallicMask?.(mask)
    return document.createElement('canvas')
  })
  const context = { canvas: mask, drawImage: vi.fn(), clearRect: vi.fn(), fillRect: vi.fn(),
    createLinearGradient: () => ({ addColorStop: vi.fn() }) }
  vi.mocked(createVehiclePaintContext).mockReturnValue(context as unknown as CanvasRenderingContext2D)
  return { naturalWidth: 768, naturalHeight: 384 } as HTMLImageElement
}

it('preserves solid, reflective and ghost ordering when offscreen stock bodies use no sprite', () => {
  const { scene, images, shaders } = fakeScene()
  const image = mockMetallicArtwork()
  const ghost = { car: 'blue', t: 1, x: 30, y: 0, z: 0, angle: 0, structureRunId: null,
    appearance: { paint: 'factory' } } as const
  const renderer = new VehicleSpriteRenderer(scene as unknown as Phaser.Scene, () => image, undefined, {
    ghost, playerAppearance: { car: 'red', paint: 'blue', finish: 'metallic' },
    reflectionLight: { angle: 0, strength: 1, night: false, dynamic: true },
  })
  const pose = { angle: 0, scaleX: 1, scaleY: 1, depth: 5 }
  function draw(cull: boolean) {
    renderer.beginFrame()
    if (cull) renderer.skipStockBody('blue')
    else renderer.draw('blue', -400, 0, pose)
    renderer.drawPlayer('red', 10, 0, pose)
    renderer.drawGhost(ghost, 1, 5)
    renderer.draw('yellow', 50, 0, { ...pose, depth: 15 })
    renderer.endFrame()
    return images.filter(sprite => sprite.visible && sprite.x !== -400).map(sprite => [sprite.x, sprite.depth])
  }
  const uncullDepths = draw(false)
  const reflectionDepth = shaders[0]?.sprite.depth
  expect(reflectionDepth).toBeGreaterThan(5 - 0.1 / 2)
  expect(draw(true)).toEqual(uncullDepths)
  expect(shaders[0]?.sprite.depth).toBe(reflectionDepth)
  expect(images.filter(sprite => sprite.visible)).toHaveLength(3)
  expect(draw(false)).toEqual(uncullDepths)
  expect(shaders[0]?.sprite.depth).toBe(reflectionDepth)
  expect(images.filter(sprite => sprite.visible)).toHaveLength(4)
  renderer.destroy()
})

it('does not advance the sprite ordinal for missing stock art', () => {
  const { scene, images } = fakeScene()
  const bitmap = { naturalWidth: 768, naturalHeight: 384 } as HTMLImageElement
  const renderer = new VehicleSpriteRenderer(scene as unknown as Phaser.Scene, car => car === 'blue' ? undefined : bitmap)
  renderer.beginFrame()
  renderer.skipStockBody('blue')
  renderer.draw('red', 0, 0, { angle: 0, scaleX: 1, scaleY: 1, depth: 5 })
  renderer.endFrame()
  expect(images[0]?.depth).toBe(4.9)
  renderer.destroy()
})

function metallicPaintFixture() {
  const image = mockMetallicArtwork()
  return (scene: ReturnType<typeof fakeScene>['scene'], dynamic = true) =>
    new VehicleSpriteRenderer(scene as unknown as Phaser.Scene, () => image,
      { blue: { equipped: 'silver', owned: ['silver'] } }, { nearbyPaints: [{ car: 'blue', paint: 'silver' }], skin: undefined, sun: undefined, rarityEffects: undefined,
      playerAppearance: { car: 'blue', paint: 'silver', finish: 'metallic' },
      reflectionLight: { angle: Math.PI / 2, strength: .8, night: false, dynamic } })
}

function expectReflectionLayering(local: ReturnType<typeof fakeScene>['shaders'][number] | undefined, images: ReturnType<typeof fakeScene>['images']): void {
  expect(local?.sprite.originX).toBe(images[0]?.originX)
  expect(local?.sprite.width).toBe(images[0]?.displayWidth)
  expect(local?.sprite.depth).toBeGreaterThan(images[0]?.depth ?? 0)
  expect(local?.sprite.depth).toBeLessThan(images[1]?.depth ?? 0)
}

it('renders world-aligned reflections only on the equipped car when a nearby racer shares its paint', () => {
  const { scene, images, shaders } = fakeScene()
  const renderer = metallicPaintFixture()(scene)
  expect(scene.textures.addCanvas).toHaveBeenCalledTimes(3)
  renderer.beginFrame()
  renderer.drawPlayer('blue', 10, 0, { angle: 0, scaleX: .8, scaleY: 1.1, depth: 5 })
  renderer.drawPaint('blue', 'silver', 20, { y: 1, angle: Math.PI / 2, scaleX: 1, scaleY: 1, depth: 5 })
  renderer.endFrame()
  const local = shaders[0]
  expect(local?.sprite.texture.key).toBe('trackforge-shop-paint-blue-stock-silver-metallic-reflection')
  expect(images[1]?.texture.key).toBe('trackforge-player-paint-blue-silver')
  expect((local?.uniforms().lightDirection as number[] | undefined ?? [])[1]).toBeCloseTo(1)
  expectReflectionLayering(local, images)
  renderer.beginFrame()
  renderer.drawPlayer('blue', 10, 0, { angle: .01, scaleX: .8, scaleY: 1.1, depth: 5 })
  renderer.endFrame()
  expect((local?.uniforms().lightDirection as number[] | undefined ?? [])[0]).toBeCloseTo(Math.sin(.01))
  renderer.beginFrame()
  renderer.drawPlayer('blue', 10, 0, { angle: 2 * Math.PI + .01, scaleX: .8, scaleY: 1.1, depth: 5 })
  renderer.endFrame()
  expect((local?.uniforms().lightDirection as number[] | undefined ?? [])[0]).toBeCloseTo(Math.sin(.01))
  expect(scene.add.shader).toHaveBeenCalledTimes(1)
  renderer.destroy()
  expect(local?.sprite.destroy).toHaveBeenCalledOnce()
  expect(scene.textures.remove).toHaveBeenCalledWith('trackforge-shop-paint-blue-stock-silver-metallic-reflection')
})

it('recreates masks on restart, skips them in static mode and cleans up on failure', () => {
  const { scene } = fakeScene()
  const start = metallicPaintFixture()
  start(scene).destroy()
  start(scene).destroy()
  expect(scene.textures.exists('trackforge-shop-paint-blue-stock-silver-metallic-reflection')).toBe(false)
  start(scene, false).destroy()
  const addCanvas = scene.textures.addCanvas.getMockImplementation()
  scene.textures.addCanvas.mockImplementationOnce((key, canvas) => addCanvas?.(key, canvas) ?? { add: vi.fn() })
  scene.textures.addCanvas.mockImplementationOnce(() => { throw new Error('Diffuse texture upload failed') })
  expect(() => start(scene)).toThrow('Diffuse texture upload failed')
  expect(scene.textures.exists('trackforge-shop-paint-blue-stock-silver-metallic-reflection')).toBe(false)
})


it.each([
  ['factory', 'metallic', undefined, true, 'trackforge-shop-paint-blue-stock-factory-metallic-reflection'],
  ['factory', 'metallic', undefined, false, undefined],
  ['factory', 'chrome', undefined, true, 'trackforge-shop-paint-blue-stock-factory-chrome-reflection'],
  ['cyan', 'pearlescent', undefined, true, 'trackforge-shop-paint-blue-stock-cyan-pearlescent-reflection'],
  ['factory', 'pearlescent', undefined, false, undefined],
  ['factory', 'matte', 'gold', true, 'trackforge-shop-paint-blue-stock-factory-metallic-reflection'],
  ['silver', 'matte', 'gold', true, 'trackforge-shop-paint-blue-stock-silver-metallic-reflection'],
] as const)('stages %s shop %s independently of the same body and paint in another draw',
  (paint, finish, neon, dynamic, shaderKey) => {
    const { scene, images, shaders } = fakeScene()
    const image = mockMetallicArtwork()
    const effects = { beginFrame: vi.fn(), endFrame: vi.fn(), drawNeon: vi.fn(), destroy: vi.fn() }
    const renderer = new VehicleSpriteRenderer(scene as unknown as Phaser.Scene, () => image, undefined, {
      shopTrial: { car: 'blue', paint, finish, neon },
      playerAppearance: { car: 'blue', paint: 'cyan', finish: 'metallic', neon: 'magenta' },
      nearbyPaints: [{ car: 'blue', paint }],
      rarityEffects: effects as never,
      reflectionLight: { angle: 0, strength: 1, night: false, dynamic },
    })
    const pose = { angle: 0, scaleX: 1, scaleY: 1, depth: 5 }
    renderer.beginFrame()
    renderer.drawPlayer('blue', 0, 0, pose)
    renderer.drawPaint('blue', paint, 10, { ...pose, y: 0 })
    renderer.drawPlayer('red', 20, 0, pose)
    renderer.endFrame()

    const visibleFinish = finish === 'matte' ? 'metallic' : finish
    const trialKey = `trackforge-shop-paint-blue-stock-${paint}-${visibleFinish}`
    expect(images.map(sprite => sprite.texture.key)).toEqual([
      trialKey, paint === 'factory' ? 'trackforge-vehicle-blue' : `trackforge-player-paint-blue-${paint}`, 'trackforge-vehicle-red',
    ])
    expect(shaders.map(item => item.sprite.texture.key)).toEqual(shaderKey ? [shaderKey] : [])
    if (shaderKey) expect(shaders[0]?.uniforms().finishMaterial).toEqual(finishStyle(visibleFinish)?.material)
    expect(effects.drawNeon.mock.calls.map(call => call[1])).toEqual([neon ?? 'magenta'])
    renderer.destroy()
    expect(scene.textures.remove).toHaveBeenCalledWith(trialKey)
    if (shaderKey) expect(scene.textures.remove).toHaveBeenCalledWith(shaderKey)
  })

it.each(['chrome', 'pearlescent'] as const)('updates the equipped %s lighting without re-uploading the mask', finish => {
  const { scene, shaders } = fakeScene()
  const image = mockMetallicArtwork()
  const renderer = new VehicleSpriteRenderer(scene as unknown as Phaser.Scene, () => image, undefined, {
    playerAppearance: { car: 'red', paint: 'factory', finish },
    reflectionLight: { angle: 0, strength: .8, night: true, dynamic: true },
  })
  const pose = { angle: 0, scaleX: 1, scaleY: 1, depth: 23 }
  renderer.beginFrame()
  renderer.drawPlayer('red', 0, 0, pose)
  renderer.endFrame()
  const first = shaders[0]?.uniforms()
  const uploads = scene.textures.addCanvas.mock.calls.length
  renderer.beginFrame()
  renderer.drawPlayer('red', 0, 0, { ...pose, angle: Math.PI })
  renderer.endFrame()
  expect(first?.night).toBe(1)
  expect(first?.finishBands).toEqual(finishStyle(finish)?.bands)
  expect(shaders[0]?.uniforms().lightDirection).not.toEqual(first?.lightDirection)
  expect(shaders[0]?.sprite.texture.key).toBe(`trackforge-shop-paint-red-stock-factory-${finish}-reflection`)
  expect(scene.textures.addCanvas).toHaveBeenCalledTimes(uploads)
  expect(scene.add.shader).toHaveBeenCalledOnce()
  renderer.destroy()
})

it('keys a trial finish by its loaded skin and falls back to stock when that skin is unavailable', () => {
  const { scene, images } = fakeScene()
  const image = mockMetallicArtwork()
  const id = studioSkinId('blue:shop-test', 'a'.repeat(64))
  const skin = { id, car: 'blue' as const, bitmap: document.createElement('img'), bounds: vehicleBitmapBounds('blue') }
  const lookup = vi.spyOn(vehicleBitmapArt, 'seasonalVehicleBitmap').mockReturnValueOnce(skin).mockReturnValue(undefined)
  const shopTrial = { car: 'blue', skin: id, paint: 'factory', finish: 'metallic' } as const
  const start = () => new VehicleSpriteRenderer(scene as unknown as Phaser.Scene, () => image, undefined, { shopTrial })
  const draw = (renderer: VehicleSpriteRenderer) => renderer.drawPlayer('blue', 0, 0, { angle: 0, scaleX: 1, scaleY: 1, depth: 5 })
  try {
    const loaded = start()
    draw(loaded)
    expect(loaded.playerSkinId).toBe(id)
    expect(images[0]?.texture.key).toBe(`trackforge-shop-paint-blue-${id}-factory-metallic`)
    loaded.destroy()

    const missing = start()
    draw(missing)
    expect(missing.playerSkinId).toBeUndefined()
    expect(images[1]?.texture.key).toBe('trackforge-shop-paint-blue-stock-factory-metallic')
    missing.destroy()

    lookup.mockReturnValueOnce(skin)
    vi.mocked(canApplyVehicleFinish).mockReturnValueOnce(false)
    const fixed = start()
    draw(fixed)
    expect(fixed.playerSkinId).toBeUndefined()
    expect(images[2]?.texture.key).toBe('trackforge-shop-paint-blue-stock-factory-metallic')
    fixed.destroy()
  } finally {
    lookup.mockRestore()
  }
})

it('applies purchased neon to common paint while legacy Nearby neon stays out of the render', () => {
  const { scene } = fakeScene()
  const image = { naturalWidth: 768, naturalHeight: 384 } as HTMLImageElement
  const effects = { beginFrame: vi.fn(), endFrame: vi.fn(), drawNeon: vi.fn(), drawLegendarySkin: vi.fn(), destroy: vi.fn() }
  const renderer = new VehicleSpriteRenderer(scene as unknown as Phaser.Scene, () => image,
    { blue: { equipped: 'cyan', owned: ['cyan'] } }, { nearbyPaints: [{ car: 'blue', paint: 'silver' }], rarityEffects: effects as never,
      playerAppearance: { car: 'blue', paint: 'cyan', finish: 'matte', neon: 'gold' } })
  renderer.beginFrame(.1, true)
  renderer.drawPlayer('blue', 0, 0, { angle: 0, scaleX: 1, scaleY: 1, depth: 5, moving: true })
  renderer.drawPaint('blue', 'silver', 10, { y: 0, angle: 0, scaleX: 1, scaleY: 1, depth: 5, skinId: undefined, neonColor: 'magenta' })
  expect(effects.drawNeon.mock.calls.map(call => call[1])).toEqual(['gold'])
  renderer.destroy()
})

it('binds the dedicated Sleigh normal while the same-model stock rival keeps the Green normal', () => {
  const { scene, images } = fakeScene()
  const bitmap = document.createElement('img')
  const id = 'green:santas-sleigh' as const
  const skin = { id, car: 'green' as const, bitmap, bounds: SEASONAL_VEHICLE_ART[id].bounds() }
  const sun = { texture: vi.fn((key: string) => key), apply: vi.fn() }
  const renderer = new VehicleSpriteRenderer(scene as unknown as Phaser.Scene, () => bitmap, undefined,
    { skin, sun: sun as never })
  const pose = { angle: 0, scaleX: 1, scaleY: 1, depth: 5 }
  expect(sun.texture).toHaveBeenCalledWith('trackforge-vehicle-green-santas-sleigh', id)
  expect(sun.texture).toHaveBeenCalledWith('trackforge-vehicle-green', 'green')
  expect(sun.texture).not.toHaveBeenCalledWith('trackforge-vehicle-green-santas-sleigh', 'green')
  const staged = sun.texture.mock.calls.length
  renderer.beginFrame()
  renderer.drawPlayer('green', 0, 0, pose)
  renderer.draw('green', 20, 0, pose)
  renderer.endFrame()
  expect(images[0]?.texture.key).toBe('trackforge-vehicle-green-santas-sleigh')
  expect(images[0]?.setLighting).toHaveBeenLastCalledWith(true)
  expect(images[1]?.texture.key).toBe('trackforge-vehicle-green')
  expect(images[1]?.setLighting).toHaveBeenLastCalledWith(true)
  expect(sun.texture).toHaveBeenCalledTimes(staged)
  renderer.destroy()
})

it.each(['fixed', 'paintable'] as const)('keeps a loaded %s Studio body unlit and restores pooled stock lighting', kind => {
  const { scene, images } = fakeScene()
  const bitmap = document.createElement('img')
  const id = studioSkinId('blue:not-stock', 'e'.repeat(64))
  const skin = { id, car: 'blue' as const, bitmap, bounds: vehicleBitmapBounds('blue') }
  const sun = { texture: vi.fn((key: string) => key), apply: vi.fn() }
  vi.mocked(canApplyVehicleFinish).mockReturnValueOnce(kind === 'paintable')
  const renderer = new VehicleSpriteRenderer(scene as unknown as Phaser.Scene, () => bitmap, undefined, {
    skin, sun: sun as never, playerAppearance: { car: 'blue', skin: id, paint: 'silver', finish: 'matte' },
  })
  const pose = { angle: 0, scaleX: 1, scaleY: 1, depth: 5 }
  renderer.beginFrame()
  renderer.draw('blue', 0, 0, pose)
  renderer.endFrame()
  expect(images[0]?.setLighting).toHaveBeenLastCalledWith(true)

  renderer.beginFrame()
  renderer.drawPlayer('blue', 0, 0, pose)
  renderer.endFrame()
  const key = kind === 'fixed' ? `trackforge-vehicle-${id.replace(':', '-')}` : `trackforge-player-paint-${id}-silver`
  expect(images[0]?.texture.key).toBe(key)
  expect(images[0]?.setLighting).toHaveBeenLastCalledWith(false)
  expect(sun.texture).not.toHaveBeenCalledWith(key, 'blue')

  renderer.beginFrame()
  renderer.draw('blue', 0, 0, pose)
  renderer.endFrame()
  expect(images[0]?.setLighting).toHaveBeenLastCalledWith(true)
  renderer.destroy()
})

it('keeps a faded stock body distinct from the staged ghost and restores the pooled sprite for a solid car', () => {
  const { scene, images } = fakeScene()
  const image = { naturalWidth: 768, naturalHeight: 384 } as HTMLImageElement
  const pose = { car: 'blue' as const, t: 0, x: 10, y: 20, z: 0, angle: 1, structureRunId: null }
  const ghost = { ...pose, appearance: { paint: 'silver' as const } }
  const sun = { texture: vi.fn((key: string) => key), apply: vi.fn() }
  const renderer = new VehicleSpriteRenderer(scene as unknown as Phaser.Scene, () => image, undefined,
    { ghost, sun: sun as never })
  const staged = scene.textures.addCanvas.mock.calls.length
  renderer.beginFrame()
  expect(renderer.drawGhost(pose, 1, 5)).toBe(false)
  expect(renderer.drawGhost(ghost, 1, 5)).toBe(true)
  renderer.endFrame()
  expect(images[0]?.texture.key).toBe('trackforge-ghost-blue')
  expect(images[0]?.setAlpha).toHaveBeenLastCalledWith(1)
  expect(images[0]?.setLighting).toHaveBeenLastCalledWith(false)
  const bodyPose = { angle: 0, scaleX: 1, scaleY: 1, depth: 5 }
  renderer.beginFrame()
  renderer.draw('red', 0, 0, { ...bodyPose, opacity: 0.48 })
  renderer.endFrame()
  expect(images[0]?.texture.key).toBe('trackforge-vehicle-red')
  expect(images[0]?.setAlpha).toHaveBeenLastCalledWith(0.48)
  expect(images[0]?.setLighting).toHaveBeenLastCalledWith(true)
  expect(images[0]?.depth).toBeGreaterThan(4.88)
  renderer.beginFrame()
  renderer.drawPlayer('blue', 0, 0, bodyPose)
  renderer.endFrame()
  expect(images[0]?.texture.key).toBe('trackforge-vehicle-blue')
  expect(images[0]?.setAlpha).toHaveBeenLastCalledWith(1)
  expect(images[0]?.setLighting).toHaveBeenLastCalledWith(true)
  expect(scene.textures.addCanvas).toHaveBeenCalledTimes(staged)
  renderer.destroy()
  expect(scene.textures.remove).toHaveBeenCalledWith('trackforge-ghost-blue')
})

it('stages a ghost-only skin independently of the player and Nearby lineup', () => {
  const { scene, images } = fakeScene()
  const image = { naturalWidth: 768, naturalHeight: 384 } as HTMLImageElement
  const bitmap = document.createElement('img')
  const skin = { id: 'yellow:vintage' as const, car: 'yellow' as const, bitmap, bounds: SEASONAL_VEHICLE_ART['yellow:vintage'].bounds() }
  const lookup = vi.spyOn(vehicleBitmapArt, 'seasonalVehicleBitmap').mockReturnValue(skin)
  try {
    const ghost = { car: 'yellow' as const, t: 0, x: 10, y: 20, z: 0, angle: 1, structureRunId: null,
      appearance: { paint: 'silver' as const, skin: skin.id } }
    const renderer = new VehicleSpriteRenderer(scene as unknown as Phaser.Scene, () => image, undefined, { ghost })
    renderer.beginFrame()
    expect(renderer.drawGhost(ghost, 1, 5)).toBe(true)
    expect(images[0]?.texture.key).toBe('trackforge-ghost-yellow:vintage')
    expect(createGhostVehicleArtwork).toHaveBeenCalledWith(bitmap)
    expect(images[0]?.displayWidth).toBe(skin.bounds.width)
    renderer.destroy()
  } finally {
    lookup.mockRestore()
  }
})

it.each([undefined, 'green:monster-truck'] as const)(
  'uses the stock ghost silhouette for missing or unavailable skin %s even when the player has a skin',
  skinId => {
    const { scene, images } = fakeScene()
    const image = { naturalWidth: 768, naturalHeight: 384 } as HTMLImageElement
    const playerSkin = { id: 'yellow:vintage' as const, car: 'yellow' as const, bitmap: document.createElement('img'), bounds: SEASONAL_VEHICLE_ART['yellow:vintage'].bounds() }
    const lookup = vi.spyOn(vehicleBitmapArt, 'seasonalVehicleBitmap').mockReturnValue(undefined)
    try {
      const ghost = { car: 'yellow' as const, t: 0, x: 10, y: 20, z: 0, angle: 1, structureRunId: null,
        appearance: { paint: 'silver' as const, ...(skinId ? { skin: skinId } : {}) } }
      const renderer = new VehicleSpriteRenderer(scene as unknown as Phaser.Scene, () => image, undefined, { ghost, skin: playerSkin })
      renderer.beginFrame()
      expect(renderer.drawGhost(ghost, 1, 5)).toBe(true)
      expect(images[0]?.texture.key).toBe('trackforge-ghost-yellow')
      expect(images[0]?.displayWidth).toBe(vehicleBitmapBounds('yellow').width)
      expect(createGhostVehicleArtwork).toHaveBeenCalledWith(image)
      renderer.destroy()
    } finally {
      lookup.mockRestore()
    }
  },
)

it('uses the monster truck texture and Legendary effects only for the preview player', () => {
  const { scene, images } = fakeScene()
  const image = { naturalWidth: 768, naturalHeight: 384 } as HTMLImageElement
  const monster = { id: 'green:monster-truck' as const, car: 'green' as const, bitmap: image, bounds: SEASONAL_VEHICLE_ART['green:monster-truck'].bounds() }
  const effects = { beginFrame: vi.fn(), endFrame: vi.fn(), drawNeon: vi.fn(), drawLegendarySkin: vi.fn(), destroy: vi.fn() }
  const renderer = new VehicleSpriteRenderer(scene as unknown as Phaser.Scene, () => image, undefined, { skin: monster, rarityEffects: effects as never })
  renderer.beginFrame(.1, true)
  const pose = { angle: 0, scaleX: 1, scaleY: 1, depth: 5 }
  renderer.drawPlayer('green', 0, 0, pose)
  renderer.draw('green', 10, 0, pose)
  renderer.endFrame()
  expect(images.map(sprite => sprite.texture.key)).toEqual(['trackforge-vehicle-green-monster-truck', 'trackforge-vehicle-green'])
  const monsterLength = 36 * 1.4
  expect(images[0]?.setDisplaySize).toHaveBeenCalledWith(monsterLength, monsterLength * 611 / 768)
  expect(images[0]?.originX).toBe(0.5)
  const stock = vehicleBitmapBounds('green')
  expect(images[1]?.setDisplaySize).toHaveBeenCalledWith(stock.width, stock.height)
  expect(effects.drawLegendarySkin).toHaveBeenCalledTimes(1)
  expect(effects.drawLegendarySkin).toHaveBeenCalledWith(expect.any(Object), true, 'green:monster-truck')
  renderer.destroy()
})

function rollingTruckFixture(dynamic = true) {
  const { scene, images, shaders } = fakeScene()
  const image = { naturalWidth: 768, naturalHeight: 611 } as HTMLImageElement
  const monster = { id: 'green:monster-truck' as const, car: 'green' as const, bitmap: image, bounds: SEASONAL_VEHICLE_ART['green:monster-truck'].bounds() }
  const renderer = new VehicleSpriteRenderer(scene as unknown as Phaser.Scene, () => image, undefined, {
    skin: monster, reflectionLight: { angle: 0, strength: 1, night: false, dynamic },
  })
  const pose = { angle: .5, scaleX: 1, scaleY: 1, depth: 15 }
  function frame(speed: number, running = true, delta = .05) {
    renderer.beginFrame(delta, running)
    renderer.drawPlayer('green', 12, 34, { ...pose, speed })
    renderer.endFrame()
  }
  return { renderer, frame, images, shaders, scene }
}

it('rolls the local monster tread faster with speed and freezes it when stopped or paused', () => {
  const { renderer, frame, images, shaders, scene } = rollingTruckFixture()
  frame(0)
  expect(shaders).toHaveLength(0)
  frame(12)
  const tread = shaders[0]
  expect(tread?.uniforms().phase).toBeCloseTo(.05)
  frame(36)
  expect(tread?.uniforms().phase).toBeCloseTo(.20)
  expect(tread?.uniforms().blur).toBeCloseTo(.20)
  frame(36, false)
  expect(tread?.uniforms().phase).toBeCloseTo(.20)
  frame(0)
  expect(tread?.uniforms().phase).toBeCloseTo(.20)
  expect(tread?.uniforms().blur).toBe(0)
  frame(-12)
  expect(tread?.uniforms().phase).toBeCloseTo(.15)
  expect(tread?.sprite.rotation).toBe(images[0]?.rotation)
  expect(tread?.sprite.originX).toBe(images[0]?.originX)
  expect(tread?.sprite.depth).toBeGreaterThan(images[0]?.depth ?? 0)
  expect(tread?.sprite.depth).toBeLessThan(15)
  expect(scene.add.shader).toHaveBeenCalledTimes(1)
  renderer.beginFrame(.05, true)
  renderer.draw('green', 0, 0, { angle: 0, scaleX: 1, scaleY: 1, depth: 5 })
  renderer.endFrame()
  expect(tread?.sprite.visible).toBe(false)
  renderer.destroy()
  expect(tread?.sprite.destroy).toHaveBeenCalledOnce()
})

it('does not allocate a tread shader in static graphics mode', () => {
  const { renderer, frame, shaders } = rollingTruckFixture(false)
  frame(100)
  expect(shaders).toHaveLength(0)
  renderer.destroy()
})

it('uses fixed unmasked bodywork throughout the race and keeps the independent Neon', () => {
  const { scene, images } = fakeScene()
  const stock = document.createElement('img')
  const skin = { id: 'yellow:vintage', car: 'yellow', bitmap: document.createElement('img'),
    bounds: SEASONAL_VEHICLE_ART['yellow:vintage'].bounds() } as const
  const effects = { beginFrame: vi.fn(), endFrame: vi.fn(), drawNeon: vi.fn(), drawLegendarySkin: vi.fn(), destroy: vi.fn() }
  vi.mocked(canApplyVehicleFinish).mockReturnValueOnce(false)
  const renderer = new VehicleSpriteRenderer(scene as unknown as Phaser.Scene, () => stock, undefined, {
    skin, playerAppearance: { car: 'yellow', paint: 'blue', skin: skin.id, finish: 'metallic', neon: 'gold' },
    rarityEffects: effects as never, reflectionLight: { angle: 0, strength: 1, night: true, dynamic: true },
  })
  const pose = { angle: 0, scaleX: 1, scaleY: 1, depth: 5 }
  renderer.beginFrame(.1, true)
  renderer.drawPlayer('yellow', 0, 0, pose)
  renderer.endFrame()
  expect(renderer.playerSkinId).toBe(skin.id)
  expect(images[0]?.texture.key).toBe('trackforge-vehicle-yellow-vintage')
  expect(effects.drawNeon.mock.calls.map(call => call[1])).toEqual(['gold'])
  expect(effects.drawLegendarySkin.mock.calls.map(call => call[2])).toEqual([skin.id])
  expect(scene.textures.addCanvas).not.toHaveBeenCalled()
  expect(scene.add.shader).not.toHaveBeenCalled()
  renderer.destroy()
})

it('stages finish and Neon by live slot while keeping the same model and replay independent', () => {
  const { scene, images, shaders } = fakeScene()
  const image = mockMetallicArtwork()
  const effects = { beginFrame: vi.fn(), endFrame: vi.fn(), drawNeon: vi.fn(), drawLegendarySkin: vi.fn(), destroy: vi.fn() }
  const id = studioSkinId('blue:shared', 'b'.repeat(64))
  const skin = { id, car: 'blue' as const, bitmap: image, bounds: vehicleBitmapBounds('blue') }
  const lookup = vi.spyOn(vehicleBitmapArt, 'seasonalVehicleBitmap').mockReturnValue(skin)
  const ghost = { car: 'blue', t: 0, x: 99, y: 99, z: 0, angle: 0, structureRunId: null,
    appearance: { paint: 'factory', skin: id } } as const
  const renderer = new VehicleSpriteRenderer(scene as unknown as Phaser.Scene, () => image, undefined, {
    ghost,
    nearbyPaints: [
      { car: 'blue', paint: 'factory', slot: 1, nearbyAppearance: { car: 'blue', paint: 'factory', skin: id, finish: 'chrome', neon: 'gold' } },
      { car: 'blue', paint: 'factory', slot: 2, nearbyAppearance: { car: 'blue', paint: 'factory', skin: id, finish: 'pearlescent', neon: 'violet' } },
    ],
    rarityEffects: effects as never,
    reflectionLight: { angle: 0, strength: 1, night: false, dynamic: true },
  })
  renderer.beginFrame()
  const pose = { y: 20, angle: 0, scaleX: 1, scaleY: 1, depth: 5 }
  renderer.drawPaint('blue', 'factory', 1, { ...pose, slot: 1 })
  renderer.drawPaint('blue', 'factory', 2, { ...pose, slot: 2 })
  renderer.drawGhost(ghost, 1, 5)
  renderer.endFrame()
  expect(images.map(sprite => sprite.texture.key)).toEqual([
    `trackforge-shop-paint-blue-${id}-factory-chrome`,
    `trackforge-shop-paint-blue-${id}-factory-pearlescent`,
    `trackforge-ghost-${id}`,
  ])
  expect(shaders.map(frame => frame.uniforms().finishMaterial)).toEqual([
    finishStyle('chrome')?.material, finishStyle('pearlescent')?.material,
  ])
  expect(effects.drawNeon.mock.calls.map(call => call[1])).toEqual(['gold', 'violet'])
  expect(createGhostVehicleArtwork).toHaveBeenCalledWith(image)
  renderer.destroy()
  lookup.mockRestore()
})

it.each(['fixed', 'paintable', 'disposed'])('loads a previously unseen Nearby Studio body without delaying staging (%s)', async mode => {
  const { scene, images } = fakeScene()
  const id = studioSkinId('blue:remote', 'c'.repeat(64))
  const bitmap = document.createElement('img')
  const skin = { id, car: 'blue' as const, bitmap, bounds: vehicleBitmapBounds('blue') }
  const lookup = vi.spyOn(vehicleBitmapArt, 'seasonalVehicleBitmap').mockReturnValueOnce(undefined).mockReturnValue(skin)
  const loadNearbySkin = vi.fn(() => Promise.resolve())
  const sun = { texture: vi.fn((key: string) => key), apply: vi.fn() }
  const renderer = new VehicleSpriteRenderer(scene as unknown as Phaser.Scene, () => bitmap, undefined, {
    loadNearbySkin, sun: sun as never, nearbyPaints: [
      { car: 'blue', paint: 'silver', slot: 2, nearbyAppearance: { car: 'blue', paint: 'silver', skin: id, finish: 'chrome' } },
    ],
  })
  const draw = () => {
    renderer.beginFrame()
    renderer.drawPaint('blue', 'silver', 0, { slot: 2, y: 0, angle: 0, scaleX: 1, scaleY: 1, depth: 5 })
    renderer.endFrame()
    return images[0]?.texture.key
  }
  try {
    expect(loadNearbySkin).toHaveBeenCalledWith(id)
    expect(draw()).toBe('trackforge-vehicle-blue')
    expect(renderer.nearbySkinId('blue', 2, id)).toBeUndefined()
    expect(images[0]?.setLighting).toHaveBeenLastCalledWith(true)
    if (mode === 'disposed') renderer.destroy()
    else vi.mocked(canApplyVehicleFinish).mockReturnValueOnce(mode === 'paintable')
    await Promise.resolve()
    const key = `trackforge-vehicle-${id.replace(':', '-')}`
    if (mode === 'disposed') expect(scene.textures.exists(key)).toBe(false)
    else {
      const bodyKey = mode === 'fixed' ? key : `trackforge-shop-paint-blue-${id}-silver-chrome`
      expect(draw()).toBe(bodyKey)
      expect(renderer.nearbySkinId('blue', 2, id)).toBe(id)
      expect(images[0]?.setLighting).toHaveBeenLastCalledWith(false)
      expect(sun.texture).not.toHaveBeenCalledWith(bodyKey, 'blue')
    }
  } finally {
    if (mode !== 'disposed') renderer.destroy()
    lookup.mockRestore()
  }
})
