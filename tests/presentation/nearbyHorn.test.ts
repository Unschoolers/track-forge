import { describe, expect, it } from 'vitest'
import { nearbyHorn } from '@/presentation/nearbyHorn'

const listener = { x: 12, y: 27 }

describe('Nearby horn direction', () => {
  it.each([
    ['left', -1, 0], ['right', 1, 0], ['above', 0, 1], ['below', 0, -1],
  ] as const)('places a horn %s in screen coordinates', (_name, right, forward) => {
    const source = { x: listener.x + 425 * right, y: listener.y - 425 * forward }
    const horn = nearbyHorn(listener, source, 0)
    expect(horn.volume).toBe(.5)
    expect(horn.direction?.right).toBeCloseTo(right)
    expect(horn.direction?.forward).toBeCloseTo(forward)
  })

  it('rotates with the displayed camera and normalizes diagonals before panning', () => {
    const source = { x: listener.x + 100, y: listener.y + 100 }
    const horn = nearbyHorn(listener, source, -Math.PI / 4)
    expect(horn.direction?.right).toBeCloseTo(1)
    expect(horn.direction?.forward).toBeCloseTo(0)
    expect(nearbyHorn(listener, source, Math.PI / 4).direction?.forward).toBeCloseTo(-1)
  })

  it('never invents a bearing from stale, missing or coincident poses', () => {
    const far = { x: 2200, y: 1800 }
    const faint = { type: 'horn', volume: .18 }
    expect(nearbyHorn(undefined, far, 0)).toEqual(faint)
    expect(nearbyHorn(listener, undefined, 0)).toEqual(faint)
    expect(nearbyHorn(listener, { x: NaN, y: 0 }, 0)).toEqual(faint)
    expect(nearbyHorn(listener, far, undefined)).toEqual(faint)
    expect(nearbyHorn(listener, far, NaN)).toEqual(faint)
    expect(nearbyHorn(listener, listener, Math.PI)).toEqual({ type: 'horn', volume: 1 })
  })
})
