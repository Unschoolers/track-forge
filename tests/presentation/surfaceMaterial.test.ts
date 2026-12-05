import { describe, expect, it } from 'vitest'
import { materialPatches } from '@/presentation/surfaceMaterial'

describe('shared surface weathering', () => {
  it('creates reproducible irregular deposits without unbounded work on a road mask', () => {
    const area = { x: 0, y: 0, width: 2048, height: 1024 }
    const options = { night: false, surface: 'road' as const }
    const patches = materialPatches(area, options)
    expect(patches.length).toBeGreaterThan(100)
    expect(patches.length).toBeLessThan(2200)
    expect(patches).toEqual(materialPatches(area, options))
    expect(patches.every(p => p.radiusX > 0 && p.radiusY > 0 && p.opacity <= 1)).toBe(true)
  })
  it('makes a denser, sprite-scale deposit while keeping the same material contract', () => {
    const area = { x: 256, y: 0, width: 256, height: 256 }
    const prop = materialPatches(area, { night: false, surface: 'prop' })
    expect(prop.length).toBeGreaterThan(0)
    expect(prop.every(p => p.x >= 256 && p.x < 512 && p.y >= 0 && p.y < 256)).toBe(true)
    expect(materialPatches({ ...area, width: 0 }, { night: true, surface: 'prop' })).toEqual([])
  })
})
