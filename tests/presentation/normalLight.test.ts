import { describe, expect, it } from 'vitest'
import { lightNormal } from '../../qa/visual/normalLight'

describe('normal preview lighting', () => {
  it('reverses the lighting on left, up, right and down slopes', () => {
    const diffuse = new Uint8ClampedArray(16).fill(120)
    const normals = Uint8ClampedArray.of(
      64, 128, 238, 255,
      128, 192, 238, 255,
      192, 128, 238, 255,
      128, 64, 238, 255,
    )
    const northwest = lightNormal(diffuse, normals, 'northwest')
    const southeast = lightNormal(diffuse, normals, 'southeast')

    for (const sample of [0, 4]) {
      expect(northwest[sample]).toBeGreaterThan(120)
      expect(southeast[sample]).toBeLessThan(120)
    }
    for (const sample of [8, 12]) {
      expect(northwest[sample]).toBeLessThan(120)
      expect(southeast[sample]).toBeGreaterThan(120)
    }
  })

  it.each(['northwest', 'southeast'] as const)('preserves flat pixels, hidden colors and alpha under %s light', direction => {
    const diffuse = Uint8ClampedArray.of(37, 143, 239, 255, 12, 34, 56, 0, 104, 116, 128, 137)
    const normal = Uint8ClampedArray.of(128, 128, 255, 255, 54, 202, 191, 255, 54, 202, 191, 255)
    const originalDiffuse = diffuse.slice()
    const originalNormal = normal.slice()
    const lit = lightNormal(diffuse, normal, direction)

    expect(lit).not.toBe(diffuse)
    expect(lit.slice(0, 8)).toEqual(originalDiffuse.slice(0, 8))
    expect(lit[8]).not.toBe(originalDiffuse[8])
    expect(lit[11]).toBe(137)
    expect(diffuse).toEqual(originalDiffuse)
    expect(normal).toEqual(originalNormal)
  })

  it('makes shallow relief visible and keeps highlights below clipping', () => {
    const diffuse = Uint8ClampedArray.of(128, 128, 128, 255, 245, 248, 251, 255)
    const normal = Uint8ClampedArray.of(122, 134, 255, 255, 54, 202, 191, 255)
    const lit = lightNormal(diffuse, normal, 'northwest')

    expect(lit[0]).toBeGreaterThan(132)
    expect(lit[4]).toBeGreaterThan(245)
    expect(lit[4]).toBeLessThan(lit[5] ?? 0)
    expect(lit[5]).toBeLessThan(lit[6] ?? 0)
    expect(lit[6]).toBeLessThan(255)
  })

  it('rejects whole or partial pixel count mismatches', () => {
    expect(() => lightNormal(new Uint8ClampedArray(4), new Uint8ClampedArray(8), 'northwest')).toThrow(RangeError)
    expect(() => lightNormal(new Uint8ClampedArray(5), new Uint8ClampedArray(5), 'southeast')).toThrow(RangeError)
  })
})
