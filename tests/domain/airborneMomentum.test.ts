import { describe, expect, it } from 'vitest'
import { CAR_IDS } from '@/domain/model'
import { stepVehicle } from '@/domain/race/vehiclePhysics'
import { CAR_PHYSICS_SPECS, VEHICLE_DYNAMICS_TUNING } from '@/domain/race/vehiclePhysicsConfig'
import { DRIFT_BOOST_V1_RULES } from '@/domain/race/driftBoost'
import { getVehicleStepContext, type VehicleStepContext } from '@/domain/race/trackContext'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { physicsPlayer } from '../support/physicsPlayer'

const dt = 1 / 60
const coast = { steering: 0, throttle: 0, braking: false }
const boost = { rules: DRIFT_BOOST_V1_RULES, activated: false, active: false, speedCeilingMultiplier: 1 }
const surfaces = ['street', 'dirt', 'ice', 'grass'] as const
const path = buildRoadPath([
  { x: -200, y: 0, surface: 'street' },
  { x: 200, y: 0, surface: 'street' },
], EMPTY_TERRAIN, undefined, 'point-to-point')

function airborneVehicle(car: typeof CAR_IDS[number]) {
  return { ...physicsPlayer(car), vx: 180, speed: 180, z: 30, grounded: false, contactLoad: 0 }
}

function contextFor(vehicle: ReturnType<typeof airborneVehicle>, surface: VehicleStepContext['surface']) {
  return { ...getVehicleStepContext(path, vehicle), surface, onRoad: surface !== 'grass', grade: 0.3, onCurb: false }
}

describe('airborne horizontal momentum', () => {
  it.each(CAR_IDS)('preserves %s momentum over every surface for players, boost practice and capped AI', car => {
    const initial = airborneVehicle(car)
    const tuning = VEHICLE_DYNAMICS_TUNING
    const expectedSpeed = initial.speed - tuning.resistance.aerodynamicBase *
      (initial.speed / CAR_PHYSICS_SPECS[car].max) ** 2 * dt
    for (const surface of surfaces) {
      const context = contextFor(initial, surface)
      const player = stepVehicle(initial, { ...coast, steering: 1, throttle: 1 }, context, dt)
      const practice = stepVehicle(initial, coast, context, dt, { boost })
      const rival = stepVehicle({ ...initial, player: false }, { ...coast, steering: -1, braking: true }, context, dt, { speedLimit: 100 })
      expect(player.vx).toBeCloseTo(expectedSpeed, 10)
      expect(practice.vx).toBeCloseTo(expectedSpeed, 10)
      expect(rival.vx).toBeCloseTo(expectedSpeed, 10)
      expect(practice.x).toBeCloseTo(expectedSpeed * dt, 10)
    }
  })

  it('keeps the world velocity direction and existing spin while airborne under braking and steering', () => {
    const initial = { ...airborneVehicle('red'), angle: 0.6, vx: 180, vy: 45, speed: Math.hypot(180, 45), yawRate: 1.1 }
    const context = contextFor(initial, 'dirt')
    const free = stepVehicle(initial, coast, context, dt)
    const braking = stepVehicle(initial, { steering: -1, throttle: 1, braking: true }, context, dt)
    expect(braking.vx).toBeCloseTo(free.vx, 12)
    expect(braking.vy).toBeCloseTo(free.vy, 12)
    expect(braking.vy / braking.vx).toBeCloseTo(initial.vy / initial.vx, 12)
    expect(braking.yawRate).toBeCloseTo(initial.yawRate, 12)
    expect(braking.angle).toBeCloseTo(initial.angle + initial.yawRate * dt, 12)
    expect(braking.speed).toBeLessThan(initial.speed)
  })

  it('never clamps airborne overspeed when boost expires, but restores the grounded speed policy on landing', () => {
    const initial = { ...airborneVehicle('red'), vx: 500, speed: 500 }
    const context = contextFor(initial, 'grass')
    const inAir = stepVehicle(initial, coast, context, dt, { boost })
    expect(inAir.speed).toBeGreaterThan(499)
    const landed = stepVehicle({ ...inAir, grounded: true, contactLoad: 1 }, coast, context, dt, { boost })
    expect(landed.speed).toBeLessThan(120)
  })
})
