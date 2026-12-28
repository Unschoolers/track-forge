import { expect, it } from 'vitest'
import { vehicleBodyOverlap, type VehicleOverlapBody } from '@/phaser/rendering/vehicleBodyOverlap'
import { VEHICLE_VISUAL_SCALE } from '@/presentation/vehicleArtwork'
import { vehicleBitmapBounds } from '@/presentation/vehicleBitmapArt'

const raceScale = { x: VEHICLE_VISUAL_SCALE, y: VEHICLE_VISUAL_SCALE }
const blue: VehicleOverlapBody = {
  vehicle: { x: 0, y: 0, z: 0, angle: 0 }, scale: raceScale, bounds: vehicleBitmapBounds('blue'),
}
const red: VehicleOverlapBody = { ...blue, bounds: vehicleBitmapBounds('red') }

it('grows the fade across stock body contact and removes it at the scaled art edge', () => {
  const contact = (blue.bounds.x + blue.bounds.width - red.bounds.x) * raceScale.x
  const overlapAt = (x: number) => vehicleBodyOverlap(blue, { ...red, vehicle: { ...red.vehicle, x } })
  expect(overlapAt(0)).toBe(1)
  expect(overlapAt(contact * 0.5)).toBeGreaterThan(overlapAt(contact * 0.9))
  expect(overlapAt(contact * 0.9)).toBeGreaterThan(0)
  expect(overlapAt(contact + 0.001)).toBe(0)
})

it('uses each rotated body width and leaves separate heights opaque', () => {
  const side = { ...red, vehicle: { ...red.vehicle, y: 19 } }
  expect(vehicleBodyOverlap(blue, side)).toBe(0)
  expect(vehicleBodyOverlap(blue, { ...side, vehicle: { ...side.vehicle, angle: Math.PI / 2 } })).toBeGreaterThan(0)
  expect(vehicleBodyOverlap(blue, { ...red, vehicle: { ...red.vehicle, z: 24 } })).toBe(0)
})
