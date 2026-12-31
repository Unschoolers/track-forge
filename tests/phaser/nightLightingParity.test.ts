// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import type Phaser from 'phaser'
import { NightBeamRenderer, prepareNightBeamTexture, prepareNightLampTextures, renderNightLights } from '@/phaser/rendering/nightRenderer'
import { getNightHeadlightBeam, NIGHT_HEADLIGHT } from '@/presentation/nightLighting'
import type { VehicleLightTransform } from '@/phaser/rendering/vehicleRenderer'

const vehicle = (x: number): VehicleLightTransform => ({
  car: 'blue',
  angle: 0,
  braking: false,
  headlights: [{ x, y: -5 }, { x, y: 5 }],
  taillights: [{ x: x - 30, y: -5 }, { x: x - 30, y: 5 }],
})

function graphicsImage() {
  return {
    setOrigin: vi.fn().mockReturnThis(),
    setDepth: vi.fn().mockReturnThis(),
    setBlendMode: vi.fn().mockReturnThis(),
    setAlpha: vi.fn().mockReturnThis(),
    setScale: vi.fn().mockReturnThis(),
    setPosition: vi.fn().mockReturnThis(),
    setRotation: vi.fn().mockReturnThis(),
    setVisible: vi.fn().mockReturnThis(),
    destroy: vi.fn(),
  }
}

describe('night preview / gameplay lighting parity', () => {
  afterEach(() => vi.restoreAllMocks())

  it('bakes two projectors into one soft, distance-fading texture and reuses it', () => {
    const { width, height, sourceX, farX } = NIGHT_HEADLIGHT
    const data = new Uint8ClampedArray(width * height * 4)
    const context = {
      createImageData: vi.fn(() => ({ width, height, data })),
      putImageData: vi.fn(),
    }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(context as unknown as CanvasRenderingContext2D)
    const first = getNightHeadlightBeam()
    expect(first.width).toBe(width)
    expect(getNightHeadlightBeam()).toBe(first)
    expect(context.createImageData).toHaveBeenCalledTimes(1)
    expect(context.putImageData).toHaveBeenCalledTimes(1)

    const pixel = (x: number, y: number, channel = 3) => data[(y * width + x) * 4 + channel] ?? 0
    const center = height / 2
    const near = sourceX + 14
    const left = pixel(near, center - 6)
    expect(left).toBeGreaterThan(pixel(near, center) * 1.8)
    expect(left).toBe(pixel(near, center + 5))
    expect(pixel(near, 0)).toBe(0)
    expect(pixel(sourceX, center)).toBe(0)
    expect(pixel(farX, center)).toBe(0)
    const middle = 100
    expect(pixel(middle, center)).toBeGreaterThan(pixel(middle, center - 6) * .65)
    expect(pixel(middle, center)).toBeGreaterThan(pixel(farX - 25, center))
    expect(pixel(near, center, 0)).toBeGreaterThan(pixel(near, center, 2))
    expect(pixel(farX - 25, center, 0)).toBeLessThan(pixel(farX - 25, center, 2))
  })

  it('positions one pooled beam per car and hides a retired car without leaving a trail', () => {
    const images = [graphicsImage(), graphicsImage()] as const
    let created = 0
    let registered = false
    const scene = {
      textures: {
        exists: vi.fn(() => registered),
        addCanvas: vi.fn(() => { registered = true }),
      },
      add: { image: vi.fn(() => {
        const image = images[created]
        created += 1
        if (!image) throw new Error('Unexpected additional headlight image')
        return image
      }) },
    } as unknown as Phaser.Scene
    const renderer = new NightBeamRenderer(scene, 1)
    renderer.render([vehicle(20), { ...vehicle(40), angle: Math.PI / 2 }])
    expect(scene.textures.addCanvas).toHaveBeenCalledTimes(1)
    expect(scene.add.image).toHaveBeenCalledTimes(2)
    const alpha = images[0].setAlpha.mock.calls[0]?.[0] as number | undefined
    const scale = images[0].setScale.mock.calls[0]?.[0] as number | undefined
    expect(alpha).toBeGreaterThan(0.5)
    expect(alpha).toBeLessThan(0.75) // prevent additive hotspots without going dark again
    expect(scale).toBeGreaterThan(0.8)
    expect(scale).toBeLessThan(0.95)
    if (scale === undefined) throw new Error('Expected headlight beam scale')
    expect(images[0].setPosition).toHaveBeenCalledWith(20 - NIGHT_HEADLIGHT.sourceX * scale, 0)
    expect(images[1].setPosition).toHaveBeenCalledWith(40, -NIGHT_HEADLIGHT.sourceX * scale)

    renderer.render([vehicle(22)])
    expect(scene.add.image).toHaveBeenCalledTimes(2)
    expect(images[0].setPosition).toHaveBeenLastCalledWith(22 - NIGHT_HEADLIGHT.sourceX * scale, 0)
    expect(images[1].setVisible).toHaveBeenLastCalledWith(false)
    // Tuning is applied when pooled sprites are created, not every frame.
    expect(images[0].setAlpha).toHaveBeenCalledTimes(1)
    expect(images[0].setScale).toHaveBeenCalledTimes(1)
    renderer.destroy()
    expect(images[0].destroy).toHaveBeenCalledTimes(1)
    expect(images[1].destroy).toHaveBeenCalledTimes(1)
  })

  it('renders car fixtures but no stacked geometric beams in the race effects pass', () => {
    const graphics = {
      fillStyle: vi.fn(),
      fillCircle: vi.fn(),
      fillTriangle: vi.fn(),
    } as unknown as Phaser.GameObjects.Graphics
    renderNightLights(graphics, [vehicle(20)], [])
    expect(graphics.fillCircle).toHaveBeenCalledTimes(4)
    expect(graphics.fillTriangle).not.toHaveBeenCalled()
  })

  it.each([
    ['wet', 0.39, 3], // Phaser SCREEN
    ['snow', 0.54, 1], // Phaser ADD
  ] as const)('applies %s storm exposure and compositing to both beam paths', (weather, alpha, blendMode) => {
    const image = graphicsImage()
    const mesh = graphicsImage()
    const scene = {
      textures: { exists: vi.fn(() => true) },
      add: { image: vi.fn(() => image), mesh2d: vi.fn(() => mesh) },
    } as unknown as Phaser.Scene
    const renderer = new NightBeamRenderer(scene, blendMode, weather)
    renderer.render([vehicle(20)], 0, [{ x: 40, y: 0, angle: 0, halfLength: 9, halfWidth: 5 }])
    expect(scene.add.image).toHaveBeenCalledTimes(1)
    expect(scene.add.mesh2d).toHaveBeenCalledTimes(1)
    expect(image.setAlpha).toHaveBeenCalledWith(alpha)
    expect(mesh.setAlpha).toHaveBeenCalledWith(alpha)
    expect(image.setBlendMode).toHaveBeenCalledWith(blendMode)
    expect(mesh.setBlendMode).toHaveBeenCalledWith(blendMode)
    expect(image.setVisible).toHaveBeenLastCalledWith(false)
  })

  it('reserves beams and clipping mesh without changing first-use display order', () => {
    const images = [graphicsImage(), graphicsImage()]
    const mesh = graphicsImage()
    const inserted: ReturnType<typeof graphicsImage>[] = []
    const scene = {
      textures: { exists: () => true },
      make: {
        image: vi.fn(() => images.pop()),
        mesh2d: vi.fn(() => mesh),
      },
      add: {
        existing: vi.fn((image: ReturnType<typeof graphicsImage>) => inserted.push(image)),
        image: vi.fn(),
        mesh2d: vi.fn(),
      },
    } as unknown as Phaser.Scene
    const renderer = new NightBeamRenderer(scene, 1)
    renderer.reserveVehicles(2, true)
    expect(inserted).toHaveLength(0)
    expect(scene.make.image).toHaveBeenCalledTimes(2)
    expect(scene.make.mesh2d).toHaveBeenCalledOnce()
    renderer.render([vehicle(20), vehicle(40)], 0, [{ x: 40, y: 0, angle: 0, halfLength: 9, halfWidth: 5 }])
    expect(inserted).toHaveLength(3)
    expect(inserted[1]).toBe(mesh)
    expect(scene.add.image).not.toHaveBeenCalled()
    expect(scene.add.mesh2d).not.toHaveBeenCalled()
    expect(inserted[0]?.setVisible).toHaveBeenLastCalledWith(false)
    expect(inserted[2]?.setVisible).toHaveBeenLastCalledWith(true)
    renderer.destroy()
    for (const item of inserted) expect(item.destroy).toHaveBeenCalledOnce()
  })

  it.each([[true, 1], [false, 10]] as const)('prepares the bounded lamp atlas variants once (webgl=%s)', (webgl, variants) => {
    const keys = new Set<string>()
    const addCanvas = vi.fn((key: string) => {
      keys.add(key)
      return { add: vi.fn(() => ({})) }
    })
    const textures = {
      exists: (key: string) => keys.has(key),
      addCanvas,
    } as unknown as Phaser.Textures.TextureManager
    const context = {
      scale: vi.fn(),
      createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }),
      putImageData: vi.fn(),
      createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      fillRect: vi.fn(),
    }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(context as unknown as CanvasRenderingContext2D)
    prepareNightBeamTexture(textures)
    expect([...prepareNightLampTextures(textures, webgl)]).toHaveLength(variants)
    expect(addCanvas).toHaveBeenCalledTimes(variants + 1)
    prepareNightBeamTexture(textures)
    Array.from(prepareNightLampTextures(textures, webgl))
    expect(addCanvas).toHaveBeenCalledTimes(variants + 1)
  })
})
