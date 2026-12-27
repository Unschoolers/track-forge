import { describe, expect, it } from 'vitest'
import { CLOUD_TEXTURE_SIZE, cloudTexturePixels, cloudExpansion, cloudOpacity, cloudMotion } from '@/phaser/rendering/cloudParticleArt'

describe('2D cloud particle artwork', () => {
  it('has a transparent border, a dense interior and varied shading', () => {
    const pixels = cloudTexturePixels()
    const size = CLOUD_TEXTURE_SIZE
    expect(pixels.length).toBe(size * size * 4)
    const shades = new Set<number>()
    let maxAlpha = 0
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4
        const alpha = pixels[i + 3] ?? 0
        if (x === 0 || y === 0 || x === size - 1 || y === size - 1) expect(alpha).toBe(0)
        if (alpha > 160) shades.add(pixels[i] ?? 0)
        maxAlpha = Math.max(maxAlpha, alpha)
      }
    }
    expect(maxAlpha).toBeGreaterThan(220)
    expect(shades.size).toBeGreaterThan(15)
    expect(cloudTexturePixels()).toEqual(pixels)
  })

  it('feathers the smoke without opaque stamps or abrupt adjacent alpha steps', () => {
    const data = cloudTexturePixels()
    const size = CLOUD_TEXTURE_SIZE
    let steepestStep = 0
    for (let y = 0; y < size - 1; y++) {
      for (let x = 0; x < size - 1; x++) {
        const i = (y * size + x) * 4 + 3
        const alpha = data[i] ?? 0
        steepestStep = Math.max(steepestStep,
          Math.abs(alpha - (data[i + 4] ?? 0)),
          Math.abs(alpha - (data[i + size * 4] ?? 0)))
      }
    }
    expect(steepestStep).toBeLessThan(32)
  })

  it('expands quickly and dissipates smoothly', () => {
    expect(cloudExpansion(0)).toBe(0)
    expect(cloudExpansion(.5)).toBe(.75)
    expect(cloudExpansion(1)).toBe(1)
    expect(cloudOpacity(.15)).toBeGreaterThan(cloudOpacity(0))
    expect(cloudOpacity(.8)).toBeLessThan(cloudOpacity(.4))
    expect(cloudOpacity(1)).toBe(0)
  })

  it('varies rotation and wind drift deterministically within a small bound', () => {
    const first = cloudMotion(1)
    expect(cloudMotion(1)).toEqual(first)
    expect(cloudMotion(2).angle).not.toBe(first.angle)
    expect(cloudMotion(2).spin).toBe(-first.spin)
    for (let i = 0; i < 180; i++) {
      const motion = cloudMotion(i)
      expect(Math.hypot(motion.driftX, motion.driftY)).toBeLessThanOrEqual(8.000001)
    }
  })
})
