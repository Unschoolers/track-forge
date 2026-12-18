import { describe, expect, it } from 'vitest'
import { MONSTER_TRUCK_SKIN_ID, VINTAGE_SKIN_ID } from '@/domain/progression/vehicleSkins'
import { resolveVehicleLightAnchors } from '@/presentation/vehicleArtwork'
import { transformVehicleLights } from '@/phaser/rendering/vehicleRenderer'

describe('skin light anchors', () => {
  it('preserves all stock lamp coordinates', () => {
    expect(['blue', 'red', 'green', 'yellow'].map(car => {
      const { headlights, taillights } = resolveVehicleLightAnchors(car as 'blue' | 'red' | 'green' | 'yellow')
      return { headlights, taillights }
    })).toEqual([
      { headlights: [{ x: 19, y: -4 }, { x: 19, y: 4 }], taillights: [{ x: -19, y: -4 }, { x: -19, y: 4 }] },
      { headlights: [{ x: 21, y: -5 }, { x: 21, y: 5 }], taillights: [{ x: -20.5, y: -6 }, { x: -20.5, y: 6 }] },
      { headlights: [{ x: 16, y: -5 }, { x: 16, y: 5 }], taillights: [{ x: -16, y: -7 }, { x: -16, y: 7 }] },
      { headlights: [{ x: 22, y: -6 }, { x: 22, y: 6 }], taillights: [{ x: -23, y: -7 }, { x: -23, y: 7 }] },
    ])
  })
  it('rotates skin lights and falls back for a mismatched skin', () => {
    const lights = transformVehicleLights('green', { x: 10, y: 20, angle: Math.PI / 2 }, true, { x: 1, y: 1 }, MONSTER_TRUCK_SKIN_ID)
    expect(lights.headlights[0].x).toBeCloseTo(15.8)
    expect(lights.headlights[0].y).toBeCloseTo(40.9)
    expect(lights.taillights[0].y).toBeCloseTo(-0.3)
    expect(resolveVehicleLightAnchors('green', VINTAGE_SKIN_ID)).toBe(resolveVehicleLightAnchors('green'))
    expect(resolveVehicleLightAnchors('yellow', VINTAGE_SKIN_ID).headlights[0]).toEqual({ x: 22.5, y: -7.1 })
  })
  it('uses a supplied preview override without changing the defaults', () => {
    const override = { headlights: [{ x: 1, y: 2 }, { x: 3, y: 4 }], taillights: [{ x: 5, y: 6 }, { x: 7, y: 8 }] } as const
    expect(resolveVehicleLightAnchors('yellow', VINTAGE_SKIN_ID, override)).toBe(override)
    const rotated = transformVehicleLights('yellow', { x: 10, y: 20, angle: Math.PI / 2 }, true, { x: 1, y: 1 }, { skin: VINTAGE_SKIN_ID, override })
    expect(rotated.headlights[0].x).toBeCloseTo(8)
    expect(rotated.headlights[0].y).toBeCloseTo(21)
    expect(rotated.taillights[0].x).toBeCloseTo(4)
    expect(rotated.taillights[0].y).toBeCloseTo(25)
    expect(resolveVehicleLightAnchors('green', VINTAGE_SKIN_ID, override)).toBe(resolveVehicleLightAnchors('green'))
  })
})
