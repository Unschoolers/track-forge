import { describe, expect, it } from 'vitest'
import { createMaterialCoverage } from '@/presentation/materialCoverage'

describe('rendered material coverage', () => {
  it('samples the clipped alpha mask in world coordinates, with no dependence on color', () => {
    const plan = { origin: { x: -100, y: 50 }, extent: { x: 200, y: 100 }, width: 2, height: 2 }
    const pixels = new Uint8ClampedArray([255,255,255,0, 0,0,0,255, 0,0,0,128, 255,255,255,64])
    const coverage = createMaterialCoverage(plan, pixels)
    pixels.fill(0)
    expect(coverage({ x: -50, y: 75 })).toBe(0)
    expect(coverage({ x: 50, y: 75 })).toBe(1)
    expect(coverage({ x: -50, y: 125 })).toBeCloseTo(128 / 255)
    expect(coverage({ x: 50, y: 125 })).toBeCloseTo(64 / 255)
    expect(coverage({ x: 100, y: 75 })).toBe(0)
    expect(coverage({ x: -101, y: 75 })).toBe(0)
    expect(coverage({ x: 50, y: 150 })).toBe(0)
  })
})
