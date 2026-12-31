import { describe, expect, it } from 'vitest'
import type { CarId } from '@/domain/model'
import { createDriftBuild, DEFAULT_DRIFT_BUILD, type DriftAttribute } from '@/domain/race/driftBuild'
import { road, sprint } from '@/domain/race/driftLayouts'
import { startDriftRun, stepDriftRun } from '@/domain/race/driftRun'
import type { DriverInput } from '@/domain/race/raceState'
import { driftSteeringLimit, type DriftVehicle } from '@/domain/race/driftTraction'
import { DriftTrial } from '@/domain/race/driftTrial'
import { resolveDriftCalibration } from '@/domain/race/driftCalibration'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import { createRace } from '@/domain/race/raceFactory'
import { stepDriftVehicle } from '@/domain/race/vehiclePhysics'
import { createSetup, drive } from '../../qa/lanes/driftTrace'

const minimumBuild = createDriftBuild({ steering: 1, rearGrip: 1, power: 1, braking: 1 })

function handlingPair(car: CarId, attribute: DriftAttribute, speed = 200) {
  const { vehicle, context } = createSetup(car, speed)
  const low = resolveDriftCalibration(car, minimumBuild)
  const high = resolveDriftCalibration(car, createDriftBuild({ ...minimumBuild, [attribute]: 10 }))
  return {
    vehicle,
    compare(input: DriverInput, from: DriftVehicle = vehicle) {
      return {
        low: stepDriftVehicle(from, input, context, RACE_TICK_SECONDS, low),
        high: stepDriftVehicle(from, input, context, RACE_TICK_SECONDS, high),
      }
    },
  }
}

function sliding(vehicle: DriftVehicle): DriftVehicle {
  return { ...vehicle, vy: -100, speed: Math.hypot(vehicle.vx, 100),
    driftContact: { heldSeconds: 0, direction: 1, sliding: true, rearSlip: 0.5 } }
}

describe('Drift Garage handling', () => {
  it('scales the normal steering rack while preserving maximum countersteer', () => {
    const steering = resolveDriftCalibration('blue', createDriftBuild({ ...minimumBuild, steering: 10 }))
    for (const speedRatio of [0, 0.7]) {
      const stock = driftSteeringLimit('blue', speedRatio, 0)
      expect(driftSteeringLimit('blue', speedRatio, 0, steering)).toBeCloseTo(stock * 1.15, 12)
      expect(driftSteeringLimit('blue', speedRatio, 1, steering)).toBeCloseTo(Math.PI / 3, 12)
    }
    const { high, low } = handlingPair('blue', 'steering').compare(drive(0.2))
    expect(high.yawRate).toBeGreaterThan(low.yawRate)
  })

  it('adds rear grip recovery under slip while leaving ordinary contact alone', () => {
    const pair = handlingPair('green', 'rearGrip')
    const rolling = pair.compare(drive(1))
    expect(rolling.high).toEqual(rolling.low)
    const underSlip = pair.compare(drive(1), sliding(pair.vehicle))
    expect(underSlip.high.driftContact?.sliding).toBe(true)
    expect(underSlip.high.vy).toBeGreaterThan(underSlip.low.vy)
  })

  it('adds Yellow power while rolling and under sliding contact', () => {
    const pair = handlingPair('yellow', 'power', 130)
    const rolling = pair.compare(drive(0))
    expect(rolling.high.speed).toBeGreaterThan(rolling.low.speed)
    const underSlip = pair.compare(drive(1), sliding(pair.vehicle))
    expect(underSlip.high.driftContact?.sliding).toBe(true)
    expect(underSlip.high.speed).toBeGreaterThan(underSlip.low.speed)
  })

  it('changes the first brake bite only during a valid turning tap', () => {
    const pair = handlingPair('red', 'braking')
    const tapping = pair.compare(drive(1, true))
    expect(tapping.high.speed).toBeLessThan(tapping.low.speed)
    const straight = pair.compare(drive(0, true))
    expect(straight.high).toEqual(straight.low)
    const held = pair.compare(drive(1, true), {
      ...pair.vehicle, brakePressure: 0.7,
      driftContact: { heldSeconds: 1, direction: 1, sliding: false, rearSlip: 0 },
    })
    expect(held.high).toEqual(held.low)
  })

  it('matches omitted calibration tick for tick with an all-five Yellow build', () => {
    const path = road(sprint)
    let implicit = startDriftRun(path, 'yellow', sprint.laps, sprint.seconds)
    let explicit = startDriftRun(path, 'yellow', sprint.laps, sprint.seconds, { build: { ...DEFAULT_DRIFT_BUILD } })
    const frames = [
      ...Array.from({ length: 97 }, () => drive(0)),
      ...Array.from({ length: 6 }, () => drive(-1, true)),
      ...Array.from({ length: 52 }, () => drive(-1)),
    ]
    for (const input of frames) {
      implicit = stepDriftRun(implicit, input)
      explicit = stepDriftRun(explicit, input)
      expect(explicit.driver).toEqual(implicit.driver)
      expect(explicit.score).toEqual(implicit.score)
    }
    expect(implicit.driver.driftContact?.sliding).toBe(true)
  })

  it('preserves the validated trial build through recovery and a retry', () => {
    const startingBuild = { ...DEFAULT_DRIFT_BUILD, power: 10, steering: 1, braking: 4 }
    const trial = new DriftTrial(sprint.seconds, startingBuild)
    startingBuild.power = 1
    const race = createRace({ path: road(sprint), playerCar: 'yellow', difficulty: 'normal', laps: sprint.laps })
    const state = { ...trial.initialize(race), phase: 'running' as const, countdown: 0 }
    const calibration = trial.read().calibration
    expect(calibration.powerScale).toBe(1.125)
    const step = trial.step(state, drive(0), RACE_TICK_SECONDS, { next: () => 0.5 })
    const firstDriver = trial.read().driver
    const stockRun = startDriftRun(race.path, 'yellow', sprint.laps, sprint.seconds)
    expect(firstDriver.speed).toBeGreaterThan(stepDriftRun(stockRun, drive(0)).driver.speed)
    trial.recover(step.state)
    expect(trial.read().calibration).toBe(calibration)
    expect(trial.read().driver).toEqual(trial.read().start)
    const retry = { ...trial.initialize(race), phase: 'running' as const, countdown: 0 }
    trial.step(retry, drive(0), RACE_TICK_SECONDS, { next: () => 0.5 })
    expect(trial.read().calibration).toEqual(calibration)
    expect(trial.read().driver).toEqual(firstDriver)
  })
})
