import type { CarId } from '@/domain/model'

/** Fixed test-drive profiles. Garage allocations and Boost Practice have separate owners. */
interface DriftProfile {
  readonly lockRadians: number
  readonly lowSpeedLockRadians: number
  /** Additional fraction of drive force at low forward speed under sliding contact. */
  readonly lowSpeedPull: number
  readonly gripRecovery: number
  readonly yawDamping: number
  readonly drivenSlipRetention: number
  readonly relaxationLength: number
}

const HALF_TURN_DEGREES = 180
const LOW_SPEED_DEGREES = 40
const LOW_SPEED_LOCK = LOW_SPEED_DEGREES * Math.PI / HALF_TURN_DEGREES
const COUNTER_DEGREES = 60

export const DRIFT_PROFILES = {
  blue: { lockRadians: 0.6392, lowSpeedLockRadians: LOW_SPEED_LOCK,
    lowSpeedPull: 0, gripRecovery: 0.32, yawDamping: 3, drivenSlipRetention: 0.78, relaxationLength: 64 },
  red: { lockRadians: 0.5358, lowSpeedLockRadians: LOW_SPEED_LOCK,
    lowSpeedPull: 0, gripRecovery: 0.44, yawDamping: 3.5, drivenSlipRetention: 0.72, relaxationLength: 72 },
  green: { lockRadians: 0.752, lowSpeedLockRadians: 0.752,
    lowSpeedPull: 0, gripRecovery: 0.22, yawDamping: 4.25, drivenSlipRetention: 0.85, relaxationLength: 53 },
  yellow: { lockRadians: 0.5781, lowSpeedLockRadians: LOW_SPEED_LOCK,
    lowSpeedPull: 0.6, gripRecovery: 0.24, yawDamping: 3.75, drivenSlipRetention: 0.92, relaxationLength: 52 },
} as const satisfies Record<CarId, DriftProfile>

export const DRIFT_BRAKE_TAP = {
  maximumTapSeconds: 0.22,
  minimumForwardSpeed: 110,
  minimumSteering: 0.35,
  initialPressureScale: 0.35,
} as const

export const DRIFT_TRACTION = {
  highSpeedReduction: 0.31,
  counterLockRadians: COUNTER_DEGREES * Math.PI / HALF_TURN_DEGREES,
  contactSlipRadians: 0.012,
  rotationSpeed: 5,
  fullLoadSpeed: 85,
  peakSlipRadians: 0.9,
  initialGripLoss: 0.95,
  slidingStability: 0.01,
  releaseStability: 0.65,
  dampingSpeed: 200,
  counterSlipRadians: 0.55,
  counterGripReturn: 0.25,
} as const
