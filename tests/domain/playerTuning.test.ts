import { describe, expect, it } from 'vitest'
import { CAR_IDS } from '@/domain/model'
import { DEFAULT_PLAYER_BUILDS, LEGACY_PLAYER_BUILDS, PLAYER_STAT_BUDGET, PLAYER_ATTRIBUTES, type PlayerStatAllocation } from '@/domain/race/playerStatAllocation'
import { createPlayerTuning, playerTuningForBuild, resolvePlayerTuning, PLAYER_TUNING_REVISION, PLAYER_MAX_STAT_CHANGE, playerStatFactor, playerPerformanceValues } from '@/domain/race/playerTuning'
import { CAR_PHYSICS_SPECS, SURFACE_PHYSICS_SPECS, VEHICLE_TERRAIN_PHYSICS_SPECS } from '@/domain/race/vehiclePhysicsConfig'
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
  it.each(CAR_IDS)('adds brake stability only to new %s builds and preserves v3 snapshots', car => {
    const allocation = { ...DEFAULT_PLAYER_BUILDS[car], braking: 1 }
    const old = resolvePlayerTuning(car, { revision: 'garage-v3', allocation })
    const current = resolvePlayerTuning(car, { revision: 'garage-v4', allocation })
    expect(old.car.brakeStabilityScale).toBeUndefined()
    expect(current.car.brakeStabilityScale).toBeCloseTo(0.52)
    expect(current.car).toEqual({ ...old.car, brakeStabilityScale: 0.52 })
    expect(current.terrain).toEqual(old.terrain)
    const fixed = resolvePlayerTuning(car, { revision: 'garage-v5', allocation })
    expect(fixed.car.brakingTractionScale).toBeCloseTo(CAR_PHYSICS_SPECS[car].brakingTractionScale - 0.32)
    expect(fixed.car.brakeStabilityScale).toBeCloseTo(0.52)
    expect(createPlayerTuning({ revision: 'garage-v3', allocation })).toEqual({ revision: 'garage-v3', allocation })
    expect(createPlayerTuning({ revision: 'garage-v4', allocation })).toEqual({ revision: 'garage-v4', allocation })
    const strong = resolvePlayerTuning(car, { revision: PLAYER_TUNING_REVISION,
      allocation: { ...DEFAULT_PLAYER_BUILDS[car], braking: 10, speed: 1, acceleration: 4 } })
    expect(strong.car.brakeStabilityScale).toBeCloseTo(1.6)
    const overspent = { ...DEFAULT_PLAYER_BUILDS[car], braking: 10 }
    for (const revision of ['garage-v3', 'garage-v4', 'garage-v5']) {
      expect(() => createPlayerTuning({ revision, allocation: overspent })).toThrow(RangeError)
    }
  })
  it('preserves the truck advantage in effective dirt and grass parameters across legal builds', () => {
    const allocations: PlayerStatAllocation[] = []
    for (let speed = 1; speed <= 10; speed++) for (let acceleration = 1; acceleration <= 10; acceleration++)
      for (let handling = 1; handling <= 10; handling++) for (let braking = 1; braking <= 10; braking++) {
        const offroad = PLAYER_STAT_BUDGET - speed - acceleration - handling - braking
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
  it('keeps saved v1 and v2 builds on their original physics while new runs use fixed points', () => {
    const allocation = { ...LEGACY_PLAYER_BUILDS.red, braking: 1, handling: 2, offroad: 10 }
    const legacy = resolvePlayerTuning('red', createPlayerTuning({ revision: 'garage-v1', allocation }))
    const previous = resolvePlayerTuning('red', createPlayerTuning({ revision: 'garage-v2', allocation }))
    expect(() => createPlayerTuning({ revision: PLAYER_TUNING_REVISION, allocation })).toThrow(RangeError)
    const current = resolvePlayerTuning('red', createPlayerTuning({ revision: PLAYER_TUNING_REVISION, allocation: { ...allocation, acceleration: 3 } }))
    expect(previous.car.max).toBe(CAR_PHYSICS_SPECS.red.max)
    expect(current.car.max).toBeGreaterThan(previous.car.max)
    expect(legacy.terrain.grass.max / VEHICLE_TERRAIN_PHYSICS_SPECS.red.grass.max).toBeCloseTo(1.07)
    const v3 = resolvePlayerTuning('red', { revision: 'garage-v3', allocation: { ...allocation, acceleration: 3 } })
    expect(v3.terrain.grass.max / VEHICLE_TERRAIN_PHYSICS_SPECS.red.grass.max).toBeCloseTo(1.15)
  })
  it.each(CAR_IDS)('isolates asphalt speed and loose-surface bonuses for %s', car => {
    const resolve = (allocation: PlayerStatAllocation) =>
      resolvePlayerTuning(car, { revision: PLAYER_TUNING_REVISION, allocation })
    const factory = DEFAULT_PLAYER_BUILDS[car]
    const base = resolve({ ...factory, speed: 4, offroad: 4 })
    const speed = resolve({ ...factory, speed: 5, offroad: 4 })
    const loose = resolve({ ...factory, speed: 4, offroad: 5 })
    const both = resolve(factory)
    expect(speed.car.max - base.car.max).toBeCloseTo(9)
    expect(loose.car.max).toBe(base.car.max)
    expect(loose.terrain.street).toEqual(base.terrain.street)
    for (const surface of ['grass', 'dirt', 'ice'] as const) {
      const effective = (build: typeof base) => build.car.max * build.terrain[surface].max * SURFACE_PHYSICS_SPECS[surface].max
      expect(effective(speed)).toBeCloseTo(effective(base))
      expect(effective(loose) - effective(base)).toBeCloseTo(5)
      expect(effective(both)).toBeCloseTo(effective(loose))
      const baseline = runPlayerBalanceProbe(car, surface, base)
      const boosted = runPlayerBalanceProbe(car, surface, speed)
      expect(boosted.acceleration.speedAt20s).toBeCloseTo(baseline.acceleration.speedAt20s, 8)
      expect(boosted.acceleration.distanceAt8s).toBeCloseTo(baseline.acceleration.distanceAt8s, 8)
    }
  })
  it.each(CAR_IDS)('uses actual configured values and equal street increments for %s', car => {
    const factory = DEFAULT_PLAYER_BUILDS[car]
    const low = playerPerformanceValues(car, { speed: 4, acceleration: 4, handling: 4, braking: 4, offroad: 4 })
    const stock = playerPerformanceValues(car, factory)
    expect(stock.speed).toBe(CAR_PHYSICS_SPECS[car].max)
    expect(stock.acceleration).toBe(CAR_PHYSICS_SPECS[car].accel)
    expect(stock.handling).toBe(CAR_PHYSICS_SPECS[car].grip)
    expect(stock.braking).toBe(CAR_PHYSICS_SPECS[car].brakingTractionScale)
    expect(stock.speed - low.speed).toBeCloseTo(9)
    expect(stock.acceleration - low.acceleration).toBeCloseTo(6.5)
    expect(stock.handling - low.handling).toBeCloseTo(0.05)
    expect(stock.braking - low.braking).toBeCloseTo(0.08)
    expect(stock.offroad - low.offroad).toBeCloseTo(5)
  })
  it('applies a real tradeoff in the player pedal pipeline without mutating stock', () => {
    const allocation = { ...DEFAULT_PLAYER_BUILDS.blue, speed: 8, acceleration: 2 }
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
