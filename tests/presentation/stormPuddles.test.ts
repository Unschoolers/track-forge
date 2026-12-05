import { describe, expect, it } from 'vitest'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { PuddleContact, puddleCoverage, puddleBasinGLSL } from '@/presentation/stormPuddles'

const geometry = buildTrackGeometry({
  routeKind: 'point-to-point', terrain: { cellSize: 32, cells: [] },
  points: [{ x: -300, y: 0, surface: 'street' }, { x: 300, y: 0, surface: 'street' }],
})
const car = { x: 0, y: 0, angle: 0, speed: 200, grounded: true,
  currentSurface: 'street' as const, structureRunId: null, pathIndex: 50, finishedAt: null }

describe('storm puddle contact', () => {
  it('uses the same world-space basin thresholds as the shader', () => {
    expect(puddleBasinGLSL).toContain('smoothstep(0.52, 0.67, basin)')
    expect(puddleCoverage({ x: 0, y: 0 })).toBe(1)
    expect(puddleCoverage({ x: -75, y: 0 })).toBe(0)
  })

  it('returns only wheel positions on wet asphalt, not dry asphalt, roadside or raised vehicles', () => {
    const contact = new PuddleContact(geometry)
    const indexAt = (x: number) => geometry.ribbon.reduce((best, item, i) =>
      Math.abs(item.center.x - x) < Math.abs((geometry.ribbon[best]?.center.x ?? Infinity) - x) ? i : best, 0)
    const wet = { ...car, pathIndex: indexAt(0) }
    expect(contact.wheels(wet).length).toBeGreaterThan(0)
    expect(contact.wheels(wet).every(wheel => Math.abs(wheel.y) === 7)).toBe(true)
    expect(contact.wheels({ ...wet, x: -75, pathIndex: indexAt(-75) })).toEqual([])
    expect(contact.wheels({ ...wet, y: 100 })).toEqual([])
    expect(contact.wheels({ ...wet, grounded: false })).toEqual([])
    expect(contact.wheels({ ...wet, structureRunId: 'deck' })).toEqual([])
    expect(contact.wheels({ ...wet, speed: 0 })).toEqual([])
    expect(contact.wheels({ ...wet, currentSurface: 'dirt' })).toEqual([])
  })
})
