import { describe, expect, it } from 'vitest'
import { requireFixture } from '../fixtures/requireFixture'
import { asTrackId, CAR_IDS } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { createRace } from '@/domain/race/raceFactory'
import { advanceVehicle, raceVehicleContext } from '@/domain/race/raceVehicleStepper'
import { stepVehicle } from '@/domain/race/vehiclePhysics'
import { CAR_PHYSICS_SPECS, VEHICLE_TERRAIN_PHYSICS_SPECS } from '@/domain/race/vehiclePhysicsConfig'

const track = createStarterTrack(asTrackId('player-isolation'), 1)
const path = buildRoadPath(track.points, track.terrain)
const input = { throttle: 1, braking: false, steering: 0 }
const random = { next: () => 0.5 }
const dt = 1 / 60

describe('player-only race physics', () => {
  it.each(CAR_IDS)('changes %s player physics but not a same-color Hard AI rival', car => {
    const options = { path, playerCar: car, difficulty: 'hard' as const, laps: 1 }
    const stock = createRace(options)
    const chassis = { ...CAR_PHYSICS_SPECS[car], accel: CAR_PHYSICS_SPECS[car].accel * 1.1 }
    const surface = { ...VEHICLE_TERRAIN_PHYSICS_SPECS[car].street }
    const physics = { car: chassis, terrain: { ...VEHICLE_TERRAIN_PHYSICS_SPECS[car], street: surface } }
    const tuned = createRace({ ...options, playerPhysics: physics })
    const snapshot = requireFixture(tuned.playerPhysics)
    const player = requireFixture(stock.vehicles[0])
    const rival = requireFixture(stock.vehicles.find(vehicle => !vehicle.player && vehicle.car === car))
    const baseline = advanceVehicle(player, stock, input, dt, random, undefined)
    const upgraded = advanceVehicle(player, tuned, input, dt, random, undefined)
    expect(upgraded.speed).toBeGreaterThan(baseline.speed)
    // Use the same initial grid and random source to isolate configuration
    // from the legitimate downstream traffic effects of a faster player.
    expect(advanceVehicle(rival, tuned, undefined, dt, random, undefined))
      .toEqual(advanceVehicle(rival, stock, undefined, dt, random, undefined))
    expect(advanceVehicle(rival, tuned, input, dt, random, undefined))
      .toEqual(advanceVehicle(rival, stock, input, dt, random, undefined))
    expect(() => stepVehicle(rival, input, raceVehicleContext(stock, rival), dt,
      undefined, undefined, undefined, snapshot)).toThrow('Player physics cannot be applied to an AI vehicle')
    chassis.accel = 1
    surface.grip = 0.01
    expect(snapshot.car.accel).toBe(CAR_PHYSICS_SPECS[car].accel * 1.1)
    expect(snapshot.terrain.street.grip).toBe(VEHICLE_TERRAIN_PHYSICS_SPECS[car].street.grip)
    expect(Object.isFrozen(snapshot.car)).toBe(true)
    expect(Object.isFrozen(snapshot.terrain.street)).toBe(true)
    expect(createRace(options).playerPhysics).toBeUndefined()
  })
})
