import { describe, expect, it } from 'vitest'
import { CAR_IDS } from '@/domain/model'
import { CAR_PHYSICS_SPECS, VEHICLE_TERRAIN_PHYSICS_SPECS } from '@/domain/race/vehiclePhysicsConfig'
import { runPlayerBalanceProbe } from '../../qa/lanes/balancePlayerProbes'
import { ATTRIBUTES, perturbPlayerPhysics, runPlayerSensitivityMatrix } from '../../qa/lanes/playerStatSensitivity'

describe('player stat calibration', () => {
  it('keeps every zero-delta probe identical to stock and does not mutate specs', () => {
    const before = JSON.stringify([CAR_PHYSICS_SPECS, VEHICLE_TERRAIN_PHYSICS_SPECS])
    for (const car of CAR_IDS) {
      const stock = runPlayerBalanceProbe(car, 'street')
      for (const attribute of ATTRIBUTES) {
        expect(runPlayerBalanceProbe(car, 'street', perturbPlayerPhysics(car, attribute, 0))).toEqual(stock)
      }
    }
    expect(JSON.stringify([CAR_PHYSICS_SPECS, VEHICLE_TERRAIN_PHYSICS_SPECS])).toBe(before)
  })

  it('changes measured straight speed and acceleration in the expected direction', () => {
    const stock = runPlayerBalanceProbe('blue', 'street')
    const speed = runPlayerBalanceProbe('blue', 'street', perturbPlayerPhysics('blue', 'speed', 0.1))
    const acceleration = runPlayerBalanceProbe('blue', 'street', perturbPlayerPhysics('blue', 'acceleration', 0.1))
    expect(speed.acceleration.speedAt20s).toBeGreaterThan(stock.acceleration.speedAt20s)
    expect(acceleration.acceleration.distanceAt1_5s).toBeGreaterThan(stock.acceleration.distanceAt1_5s)
  })

  it('makes effective braking upgrades shorten stopping distance on all four stock cars', () => {
    for (const car of CAR_IDS) {
      const weaker = runPlayerBalanceProbe(car, 'street', perturbPlayerPhysics(car, 'braking', -0.1))
      const stock = runPlayerBalanceProbe(car, 'street')
      const stronger = runPlayerBalanceProbe(car, 'street', perturbPlayerPhysics(car, 'braking', 0.1))
      expect(weaker.braking.stopped && stock.braking.stopped && stronger.braking.stopped).toBe(true)
      expect(stronger.braking.distance).toBeLessThan(stock.braking.distance)
      expect(weaker.braking.distance).toBeGreaterThan(stock.braking.distance)
      expect(stronger.acceleration).toEqual(stock.acceleration)
    }
  })

  it('changes loose-surface response without changing asphalt', () => {
    const override = perturbPlayerPhysics('yellow', 'offroad', 0.1)
    expect(runPlayerBalanceProbe('yellow', 'street', override)).toEqual(runPlayerBalanceProbe('yellow', 'street'))
    expect(runPlayerBalanceProbe('yellow', 'grass', override).acceleration.distanceAt1_5s)
      .toBeGreaterThan(runPlayerBalanceProbe('yellow', 'grass').acceleration.distanceAt1_5s)
    expect(() => perturbPlayerPhysics('yellow', 'offroad', Number.NaN)).toThrow(RangeError)
    expect(() => perturbPlayerPhysics('yellow', 'offroad', 0.11)).toThrow(RangeError)
  })

  it('accounts for every matched perturbation with finite physical outputs', () => {
    const result = runPlayerSensitivityMatrix()
    expect(result.baselines).toHaveLength(16)
    expect(result.samples).toHaveLength(320)
    expect(new Set(result.samples.map(({ attribute, delta, probe }) =>
      [attribute, delta, probe.car, probe.surface].join('/'))).size).toBe(320)
    for (const { probe } of result.samples) {
      expect(Number.isFinite(probe.acceleration.speedAt20s)).toBe(true)
      expect(Number.isFinite(probe.cornering.meanSlipAngle)).toBe(true)
      expect(Number.isFinite(probe.braking.distance)).toBe(true)
    }
  })
})
