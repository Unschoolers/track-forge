import { expect } from 'vitest'
import { DEFAULT_PLAYER_BUILDS, transferPlayerStatPoint, type PlayerStatAllocation } from '@/domain/race/playerStatAllocation'
import type { RaceSessionSnapshot } from '@/application/race/raceSessionTypes'
import type { CarId } from '@/domain/model'
import type { DriftBuild } from '@/domain/race/driftBuild'
import { resolveDriftCalibration } from '@/domain/race/driftCalibration'
import { PLAYER_TUNING_REVISION, resolvePlayerTuning, type PlayerTuning } from '@/domain/race/playerTuning'

export function raceTuning(allocation: PlayerStatAllocation): PlayerTuning {
  return { revision: PLAYER_TUNING_REVISION, allocation }
}

/** Check the selected driver and the actual simulation, including the stock case. */
function expectPlayer({ setup, state }: RaceSessionSnapshot, car: CarId) {
  expect(setup?.car).toBe(car)
  expect(state?.vehicles.find(vehicle => vehicle.player)?.car).toBe(car)
}

export function expectRaceTuning(run: RaceSessionSnapshot, car: CarId, tuning: PlayerTuning | undefined) {
  expectPlayer(run, car)
  expect(run.setup?.driftTrial).toBeUndefined()
  expect(run.setup?.playerTuning).toEqual(tuning)
  expect(run.state?.playerPhysics).toEqual(tuning && resolvePlayerTuning(car, tuning))
}

export function expectDriftTuning(run: RaceSessionSnapshot, car: CarId, build: DriftBuild) {
  expectPlayer(run, car)
  expect(run.setup?.playerTuning).toBeUndefined()
  expect(run.state?.playerPhysics).toBeUndefined()
  expect(run.setup?.driftTrial?.read().calibration).toEqual(resolveDriftCalibration(car, build))
}

/** Two distinct builds catch callers that accidentally tune the default car. */
export const garageBuilds = {
  ...DEFAULT_PLAYER_BUILDS,
  red: transferPlayerStatPoint(DEFAULT_PLAYER_BUILDS.red, 'braking', 'speed'),
  green: transferPlayerStatPoint(DEFAULT_PLAYER_BUILDS.green, 'speed', 'handling'),
}
