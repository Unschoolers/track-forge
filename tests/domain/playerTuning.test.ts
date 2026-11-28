import { describe, expect, it } from 'vitest'
import { CAR_IDS } from '@/domain/model'
import { DEFAULT_PLAYER_BUILDS, PLAYER_ATTRIBUTES } from '@/domain/race/playerStatAllocation'
import { createPlayerTuning, playerTuningForBuild, resolvePlayerTuning, PLAYER_TUNING_REVISION, PLAYER_POINT_SCALE } from '@/domain/race/playerTuning'
import { CAR_PHYSICS_SPECS, VEHICLE_TERRAIN_PHYSICS_SPECS } from '@/domain/race/vehiclePhysicsConfig'
import { runPlayerBalanceProbe } from '../../qa/lanes/balancePlayerProbes'
import { requireFixture } from '../fixtures/requireFixture'

describe('playable garage mapping', () => {
  it.each(CAR_IDS)('preserves %s stock physics at the factory allocation', car => {
    expect(playerTuningForBuild(car, DEFAULT_PLAYER_BUILDS[car])).toBeUndefined()
    const tuning = createPlayerTuning({ revision: PLAYER_TUNING_REVISION, allocation: DEFAULT_PLAYER_BUILDS[car] })
    expect(resolvePlayerTuning(car, tuning)).toEqual({ car: CAR_PHYSICS_SPECS[car], terrain: VEHICLE_TERRAIN_PHYSICS_SPECS[car] })
    for (const key of PLAYER_ATTRIBUTES) {
      expect(Math.max(DEFAULT_PLAYER_BUILDS[car][key] - 1, 10 - DEFAULT_PLAYER_BUILDS[car][key]) * PLAYER_POINT_SCALE[key]).toBeLessThanOrEqual(0.1)
    }
  })
  it('applies a real tradeoff in the player pedal pipeline without mutating stock', () => {
    const allocation = { ...DEFAULT_PLAYER_BUILDS.blue, speed: 8, acceleration: 4 }
    const tuning = requireFixture(playerTuningForBuild('blue', allocation))
    const physics = resolvePlayerTuning('blue', tuning)
    const stock = runPlayerBalanceProbe('blue', 'street')
    const modified = runPlayerBalanceProbe('blue', 'street', physics)
    expect(physics.car.max).toBeGreaterThan(CAR_PHYSICS_SPECS.blue.max)
    expect(modified.acceleration.distanceAt1_5s).toBeLessThan(stock.acceleration.distanceAt1_5s)
    expect(Object.isFrozen(tuning.allocation)).toBe(true)
    expect(() => createPlayerTuning({ revision: 'unknown', allocation })).toThrow()
  })
})
