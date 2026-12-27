import { afterEach, describe, expect, it, vi } from 'vitest'
import type Phaser from 'phaser'
import type { LampLight } from '@/phaser/rendering/lampPostRenderer'
import type { MaskPlan } from '@/presentation/wetRoadMask'
import { createWetLampReflectionTexture, lampReflectionAlpha } from '@/phaser/rendering/wetLampReflectionTexture'

const plan: MaskPlan = { origin: { x: -100, y: -50 }, extent: { x: 2048, y: 1024 }, width: 1024, height: 512 }
const lamp: LampLight = {
  center: { x: 120, y: 50 }, fixture: { x: 100, y: 50 }, angle: 0, radius: 46, intensity: .12, bridge: false,
}

function textureHarness() {
  const context = {
    setTransform: vi.fn(), globalCompositeOperation: 'source-over', save: vi.fn(), restore: vi.fn(),
    translate: vi.fn(), rotate: vi.fn(), drawImage: vi.fn(),
  }
  const refresh = vi.fn()
  const createCanvas = vi.fn(() => ({ context, refresh }))
  const scene = { textures: { createCanvas } } as unknown as Phaser.Scene
  return { scene, createCanvas, context, refresh }
}

afterEach(() => vi.unstubAllGlobals())

describe('baked wet streetlamp reflections', () => {
  it('retains a bright elongated core with smooth transparent edges', () => {
    expect(lampReflectionAlpha(0, 0)).toBeCloseTo(.88)
    expect(lampReflectionAlpha(.55, 0)).toBeGreaterThan(lampReflectionAlpha(.55, .08))
    expect(lampReflectionAlpha(.55, 0)).toBeGreaterThan(lampReflectionAlpha(.8, 0))
    expect(lampReflectionAlpha(.87, 0)).toBe(0)
    expect(lampReflectionAlpha(0, .20)).toBe(0)
  })

  it('bakes all grounded lamps beyond the former two-lamp budget, with one bounded upload', () => {
    const stampContext = {
      createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }),
      putImageData: vi.fn(),
    }
    const stamp = { width: 0, height: 0, getContext: () => stampContext }
    vi.stubGlobal('document', { createElement: () => stamp })
    const { scene, createCanvas, context, refresh } = textureHarness()
    const other = { ...lamp, center: { x: 520, y: 150 }, fixture: { x: 500, y: 150 } }
    const third = { ...lamp, center: { x: 920, y: 250 }, fixture: { x: 900, y: 250 }, angle: Math.PI / 2 }
    expect(createWetLampReflectionTexture(scene, 'lamps', plan, [lamp, other, third, { ...lamp, bridge: true }], 512)).toBe('lamps')
    expect(createCanvas).toHaveBeenCalledExactlyOnceWith('lamps', 512, 256)
    expect(context.setTransform).toHaveBeenCalledWith(.25, 0, 0, .25, 25, 12.5)
    expect(context.globalCompositeOperation).toBe('lighter')
    expect(context.drawImage).toHaveBeenCalledTimes(3)
    expect(context.translate).toHaveBeenNthCalledWith(1, 112.4, 50)
    expect(context.translate).toHaveBeenNthCalledWith(3, 912.4, 250)
    expect(context.rotate).toHaveBeenNthCalledWith(3, Math.PI)
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('does not allocate a texture for a circuit without grounded lamps', () => {
    const { scene, createCanvas, refresh } = textureHarness()
    expect(createWetLampReflectionTexture(scene, 'lamps', plan, [], 512)).toBeUndefined()
    expect(createWetLampReflectionTexture(scene, 'lamps', plan, [{ ...lamp, bridge: true }], 512)).toBeUndefined()
    expect(createCanvas).not.toHaveBeenCalled()
    expect(refresh).not.toHaveBeenCalled()
  })
})
