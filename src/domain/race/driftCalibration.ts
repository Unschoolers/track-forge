import type { CarId } from '@/domain/model'
import { DEFAULT_DRIFT_BUILD, DRIFT_DEFAULT, type DriftBuild } from './driftBuild'
import { DRIFT_BRAKE_TAP, DRIFT_PROFILES } from './driftTuning'

export interface DriftCalibration {
  readonly lockRadians: number
  readonly lowSpeedLockRadians: number
  readonly gripRecovery: number
  readonly powerScale: number
  readonly initialPressureScale: number
}

const DRIFT_EFFECT_PER_POINT = { steering: 0.03, rearGrip: 0.08, power: 0.025, braking: 0.05 } as const

export function resolveDriftCalibration(car: CarId, build: DriftBuild = DEFAULT_DRIFT_BUILD): DriftCalibration {
  const profile = DRIFT_PROFILES[car]
  const steeringScale = 1 + DRIFT_EFFECT_PER_POINT.steering * (build.steering - DRIFT_DEFAULT)
  return Object.freeze({
    lockRadians: profile.lockRadians * steeringScale,
    lowSpeedLockRadians: profile.lowSpeedLockRadians * steeringScale,
    gripRecovery: profile.gripRecovery * (1 + DRIFT_EFFECT_PER_POINT.rearGrip * (build.rearGrip - DRIFT_DEFAULT)),
    powerScale: 1 + DRIFT_EFFECT_PER_POINT.power * (build.power - DRIFT_DEFAULT),
    initialPressureScale: DRIFT_BRAKE_TAP.initialPressureScale + DRIFT_EFFECT_PER_POINT.braking * (build.braking - DRIFT_DEFAULT),
  })
}
