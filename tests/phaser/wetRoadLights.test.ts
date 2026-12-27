import { describe, expect, it, vi } from 'vitest'
import type { VehicleLightTransform } from '@/phaser/rendering/vehicleRenderer'
import { wetVehicleLights } from '@/phaser/rendering/wetRoadMaterial'

vi.mock('phaser', () => ({ default: {} }))

const vehicle: VehicleLightTransform = {
  headlights: [{ x: 120, y: 48 }, { x: 120, y: 52 }],
  taillights: [{ x: 100, y: 48 }, { x: 100, y: 52 }],
  angle: 0, braking: false, car: 'blue',
}

describe('wet road vehicle lights', () => {
  it('aims the night reflections away from the body from their own fixture anchors', () => {
    const [head, tail] = wetVehicleLights([vehicle], 2, true)
    expect(head?.[0]).toBeGreaterThan(120)
    expect(tail?.[0]).toBeLessThan(100)
    expect(head?.[1]).toBe(50)
    expect(tail?.[1]).toBe(50)
    expect(head?.[3]).toBeGreaterThan(0)
    expect(tail?.[3]).toBeLessThan(0)
  })

  it('increases the red reflection under braking and honors the slot limit', () => {
    const steady = wetVehicleLights([vehicle], 2, true)
    const braking = wetVehicleLights([{ ...vehicle, braking: true }], 2, true)
    expect(braking[1]?.[3]).toBeLessThan(steady[1]?.[3] ?? 0)
    expect(wetVehicleLights([vehicle, vehicle], 2, true)).toEqual(steady)
  })

  it('keeps the daylight reflection centered on the fixtures', () => {
    expect(wetVehicleLights([vehicle], 2)).toEqual([[120, 50, 52, .92], [100, 50, 39, -.38]])
  })
})
