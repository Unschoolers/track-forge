import { describe, expect, it } from 'vitest'
import { CAR_IDS } from '@/domain/model'
import { DEFAULT_PLAYER_BUILDS, PLAYER_ATTRIBUTES, type PlayerStatAllocation } from '@/domain/race/playerStatAllocation'
import { createPlayerTuning, playerTuningForBuild, resolvePlayerTuning, PLAYER_TUNING_REVISION, PLAYER_MAX_STAT_CHANGE, playerStatFactor } from '@/domain/race/playerTuning'
import { CAR_PHYSICS_SPECS, VEHICLE_TERRAIN_PHYSICS_SPECS } from '@/domain/race/vehiclePhysicsConfig'
import { runPlayerBalanceProbe } from '../../qa/lanes/balancePlayerProbes'
import { requireFixture } from '../fixtures/requireFixture'

describe('playable garage mapping', () => {
  it.each(CAR_IDS)('preserves %s stock physics at the factory allocation', car => {
    expect(playerTuningForBuild(car, DEFAULT_PLAYER_BUILDS[car])).toBeUndefined()
    const tuning = createPlayerTuning({ revision: PLAYER_TUNING_REVISION, allocation: DEFAULT_PLAYER_BUILDS[car] })
    expect(resolvePlayerTuning(car, tuning)).toEqual({ car: CAR_PHYSICS_SPECS[car], terrain: VEHICLE_TERRAIN_PHYSICS_SPECS[car] })
    for (const key of PLAYER_ATTRIBUTES) {
      expect(playerStatFactor(car, key, 1)).toBeCloseTo(1 - PLAYER_MAX_STAT_CHANGE)
      expect(playerStatFactor(car, key, 10)).toBeCloseTo(1 + PLAYER_MAX_STAT_CHANGE)
      expect(playerStatFactor(car, key, DEFAULT_PLAYER_BUILDS[car][key])).toBe(1)
      for (let points = 2; points <= 10; points++) {
        expect(playerStatFactor(car, key, points)).toBeGreaterThan(playerStatFactor(car, key, points - 1))
      }
    }
  })
  it('preserves the truck advantage in effective dirt and grass parameters across legal builds', () => {
    const allocations: PlayerStatAllocation[] = []
    for (let speed = 1; speed <= 10; speed++) for (let acceleration = 1; acceleration <= 10; acceleration++)
      for (let handling = 1; handling <= 10; handling++) for (let braking = 1; braking <= 10; braking++) {
        const offroad = 30 - speed - acceleration - handling - braking
        if (offroad >= 1 && offroad <= 10) allocations.push({ speed, acceleration, handling, braking, offroad })
      }
    const builds = (car: 'red' | 'yellow') => allocations.map(allocation =>
      resolvePlayerTuning(car, createPlayerTuning({ revision: PLAYER_TUNING_REVISION, allocation })))
    const red = builds('red')
    const yellow = builds('yellow')
    for (const surface of ['dirt', 'grass'] as const) for (const axis of ['max', 'accel', 'grip'] as const) {
      const effective = (build: typeof red[number]) => build.car[axis] * build.terrain[surface][axis]
      expect(Math.max(...red.map(effective))).toBeLessThan(Math.min(...yellow.map(effective)))
    }
  })
  it('keeps saved v1 builds on their original physics while new runs use v2', () => {
    const allocation = { ...DEFAULT_PLAYER_BUILDS.red, braking: 1, handling: 2, offroad: 10 }
    const legacy = resolvePlayerTuning('red', createPlayerTuning({ revision: 'garage-v1', allocation }))
    const current = resolvePlayerTuning('red', createPlayerTuning({ revision: PLAYER_TUNING_REVISION, allocation }))
    expect(legacy.terrain.grass.max / VEHICLE_TERRAIN_PHYSICS_SPECS.red.grass.max).toBeCloseTo(1.07)
    expect(current.terrain.grass.max / VEHICLE_TERRAIN_PHYSICS_SPECS.red.grass.max).toBeCloseTo(1.15)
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
