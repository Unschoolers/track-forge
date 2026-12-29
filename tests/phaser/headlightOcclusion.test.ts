import { describe, expect, it } from 'vitest'
import { buildHeadlightMesh, RACE_BEAM_SCALE, type HeadlightMesh } from '@/phaser/rendering/headlightOcclusion'
import { NIGHT_HEADLIGHT } from '@/presentation/nightLighting'

const mesh = (): HeadlightMesh => ({ vertices: [], indices: [] })
const origin = { x: 0, y: 0 }
const car = { x: 70, y: 0, angle: 0, halfLength: 14, halfWidth: 8 }
const range = NIGHT_HEADLIGHT.width * RACE_BEAM_SCALE

function stripEnds(result: HeadlightMesh): number[] {
  return result.vertices.filter((_, i) => i % 16 === 8)
}

describe('headlight occlusion', () => {
  it('keeps unobstructed, behind and distant cars on the ordinary beam path', () => {
    const result = mesh()
    expect(buildHeadlightMesh(result, origin, 0, [])).toBe(false)
    expect(buildHeadlightMesh(result, origin, 0, [{ ...car, x: -80 }, { ...car, x: 300 }, { ...car, y: 200 }])).toBe(false)
    expect(result.vertices).toEqual([])
    expect(buildHeadlightMesh(result, origin, 0, [{ ...car, y: 58 }])).toBe(false)
    expect(result.vertices).toEqual([])
    expect(result.indices).toEqual([])
  })

  it('clips only obstructed rays and preserves the original texture UVs', () => {
    const result = mesh()
    expect(buildHeadlightMesh(result, origin, 0, [car])).toBe(true)
    const ends = stripEnds(result)
    expect(ends).toHaveLength(32)
    expect(Math.min(...ends)).toBeLessThanOrEqual(84)
    expect(Math.max(...ends)).toBeCloseTo(range)
    expect(result.indices).toHaveLength(32 * 8)
    for (let i = 0; i < result.vertices.length; i += 4) {
      const u = result.vertices[i + 2] ?? -1
      const v = result.vertices[i + 3] ?? -1
      expect(u).toBeGreaterThanOrEqual(0)
      expect(u).toBeLessThanOrEqual(1)
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThanOrEqual(1)
    }
  })

  it('uses the closest occluder and clears reused mesh data', () => {
    const result = mesh()
    expect(buildHeadlightMesh(result, origin, 0, [car, { ...car, x: 45 }])).toBe(true)
    expect(Math.min(...stripEnds(result))).toBeLessThanOrEqual(59)
    expect(buildHeadlightMesh(result, origin, 0, [])).toBe(false)
    expect(result.vertices).toEqual([])
    expect(result.indices).toEqual([])
  })

  it('rotates the shadow with the world-space headlight', () => {
    const first = mesh(), rotated = mesh()
    expect(buildHeadlightMesh(first, origin, 0, [car])).toBe(true)
    expect(buildHeadlightMesh(rotated, { x: 100, y: 200 }, Math.PI / 2,
      [{ ...car, x: 100, y: 270, angle: Math.PI / 2 }])).toBe(true)
    expect(rotated.vertices).toHaveLength(first.vertices.length)
    for (const [i, v] of rotated.vertices.entries()) {
      expect(v).toBeCloseTo(first.vertices[i] ?? NaN, 6)
    }
  })
})
