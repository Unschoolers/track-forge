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

  it('adds warm highlights and cool shade without changing alpha', () => {
    const normals = new Uint8ClampedArray([204, 128, 230, 255, 52, 128, 230, 255])
    const diffuse = new Uint8ClampedArray([100, 100, 100, 170, 100, 100, 100, 190])
    shadeGroundPixels(diffuse, normals, config)
    expect(diffuse[0]).toBeGreaterThan(diffuse[1] ?? 0)
    expect(diffuse[1]).toBeGreaterThan(diffuse[2] ?? 0)
    expect(diffuse[4]).toBeLessThan(diffuse[5] ?? 0)
    expect(diffuse[5]).toBeLessThan(diffuse[6] ?? 0)
    expect(diffuse[3]).toBe(170)
    expect(diffuse[7]).toBe(190)
  })

  it('keeps directional color neutral when lighting strength is zero', () => {
    const diffuse = new Uint8ClampedArray([90, 110, 130, 200])
    shadeGroundPixels(diffuse, new Uint8ClampedArray([204, 128, 230, 255]), { angle: 0, intensity: 0, ambient: .5 })
    expect([...diffuse]).toEqual([90, 110, 130, 200])
  })

  it('rejects mismatched texture data', () => {
    expect(() => shadeGroundPixels(new Uint8ClampedArray(4), new Uint8ClampedArray(8), config)).toThrow(RangeError)
  })
})
