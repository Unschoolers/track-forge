import { describe, expect, it } from 'vitest'
import { shadeGroundPixels } from '@/phaser/rendering/groundSunBake'

const config = { angle: 0, intensity: 1.3, ambient: .5 }

describe('fixed ground sunlight bake', () => {
  it('preserves flat diffuse pixels and alpha', () => {
    const diffuse = new Uint8ClampedArray([100, 120, 140, 170])
    shadeGroundPixels(diffuse, new Uint8ClampedArray([128, 128, 255, 255]), config)
    expect([...diffuse]).toEqual([100, 120, 140, 170])
  })

  it('lights opposing slopes differently and reverses with sun angle', () => {
    const normals = new Uint8ClampedArray([204, 128, 230, 255, 52, 128, 230, 255])
    const original = [100, 100, 100, 255, 100, 100, 100, 255]
    const east = new Uint8ClampedArray(original)
    const west = new Uint8ClampedArray(original)
    shadeGroundPixels(east, normals, config)
    shadeGroundPixels(west, normals, { ...config, angle: Math.PI })
    expect(east[0]).toBeGreaterThan(100)
    expect(east[4]).toBeLessThan(100)
    expect(east[0]).toBe(west[4])
    expect(east[4]).toBe(west[0])
  })

  it('rejects mismatched texture data', () => {
    expect(() => shadeGroundPixels(new Uint8ClampedArray(4), new Uint8ClampedArray(8), config)).toThrow(RangeError)
  })
})
