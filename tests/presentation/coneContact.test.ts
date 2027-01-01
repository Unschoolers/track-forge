import { describe, expect, it } from 'vitest'
import { CAR_IDS } from '@/domain/model'
import { coneContact, type ConeCar } from '@/presentation/coneContact'
import { VEHICLE_VISUAL_SCALE } from '@/presentation/vehicleArtwork'
import { vehicleBitmapBounds } from '@/presentation/vehicleBitmapArt'
import { requireFixture } from '../fixtures/requireFixture'

const car: ConeCar = {
  car: 'blue', x: 0, y: 0, angle: 0, vx: 280, vy: 0, yawRate: 0,
  grounded: true, structureRunId: null, z: 0,
}
const ahead = { x: 21, y: 0 }
const alongside = { x: 0, y: 11 }

describe('cone contact', () => {
  it.each(CAR_IDS)('kicks a direct hit forward with the stock %s footprint', id => {
    const { x, width } = vehicleBitmapBounds(id)
    const front = (x + width) * VEHICLE_VISUAL_SCALE
    const hit = requireFixture(coneContact({ ...car, car: id }, { x: front + 2, y: 0 }))

    expect(hit.vx).toBeGreaterThan(150)
    expect(hit.vy).toBeCloseTo(0)
    expect(hit.strength).toBe(1)
  })

  it('kicks a slow reversing hit back at light strength', () => {
    const hit = requireFixture(coneContact({ ...car, vx: -30 }, { x: -20, y: 0 }))

    expect(hit.vx).toBeLessThan(-30)
    expect(hit.vy).toBeCloseTo(0)
    expect(hit.strength).toBeGreaterThan(0)
    expect(hit.strength).toBeLessThan(0.3)
  })

  it('retains tangential motion and pushes the cone clear on a sideswipe', () => {
    const hit = requireFixture(coneContact(car, alongside))

    expect(hit.vx).toBeGreaterThan(50)
    expect(hit.vy).toBeGreaterThan(25)
    expect(hit.strength).toBeGreaterThan(0.2)
    expect(hit.strength).toBeLessThan(0.5)
  })

  it('uses angular motion to distinguish rear swing from separation', () => {
    const nearRear = { x: -15, y: 11 }
    const hit = requireFixture(coneContact({ ...car, vx: 0, yawRate: -2.4 }, nearRear))

    expect(hit.vy).toBeGreaterThan(30)
    expect(coneContact({ ...car, vx: 0, yawRate: 2.4 }, nearRear)).toBeUndefined()
  })

  it('casts the footprint and kick in the car heading', () => {
    const angle = Math.PI / 3
    const cos = Math.cos(angle), sin = Math.sin(angle)
    const turned = { ...car, x: 38, y: -80, angle, vx: car.vx * cos, vy: car.vx * sin }
    const tip = { x: turned.x + ahead.x * cos, y: turned.y + ahead.x * sin }
    const hit = requireFixture(coneContact(turned, tip))

    expect(Math.atan2(hit.vy, hit.vx)).toBeCloseTo(angle)
    expect(coneContact(turned, { x: turned.x + ahead.x, y: turned.y })).toBeUndefined()
  })

  it('misses beyond the side and at the rounded bumper corner', () => {
    expect(coneContact(car, { x: 0, y: 14 })).toBeUndefined()
    expect(coneContact(car, { x: 22, y: 12 })).toBeUndefined()
  })

  it('skips parked cars and foot overlap while moving away', () => {
    expect(coneContact({ ...car, vx: 0 }, ahead)).toBeUndefined()
    expect(coneContact({ ...car, vx: -80 }, ahead)).toBeUndefined()
    expect(coneContact({ ...car, vy: -30 }, alongside)).toBeUndefined()
  })

  it('skips flight and bridge decks while allowing elevated ground', () => {
    expect(coneContact({ ...car, grounded: false, z: 2 }, ahead)).toBeUndefined()
    expect(coneContact({ ...car, structureRunId: 'bridge:1', z: 24 }, ahead)).toBeUndefined()
    expect(coneContact({ ...car, z: 24 }, ahead)).toEqual(coneContact(car, ahead))
  })

  it('caps the kick at boost speeds', () => {
    const hit = requireFixture(coneContact({ ...car, vx: 450, vy: 100 }, ahead))

    expect(Math.hypot(hit.vx, hit.vy)).toBeCloseTo(300)
    expect(hit.strength).toBe(1)
  })
})
