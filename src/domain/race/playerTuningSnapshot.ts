import { createPlayerStatAllocation, LEGACY_PLAYER_STAT_BUDGET, PLAYER_STAT_BUDGET, PLAYER_ATTRIBUTES, type PlayerStatAllocation } from './playerStatAllocation.js'

export const FIXED_TUNING_REVISION = 'garage-v5'
// Issuance is independent from supported historical snapshot mappings.
export const PLAYER_TUNING_REVISION = FIXED_TUNING_REVISION
export const BRAKE_CONTROL_REVISION = 'garage-v4'
export const NEUTRAL_TUNING_REVISION = 'garage-v3'
export const PREVIOUS_TUNING_REVISION = 'garage-v2'
export const LEGACY_TUNING_REVISION = 'garage-v1'
export interface PlayerTuning {
  readonly revision: typeof FIXED_TUNING_REVISION | typeof BRAKE_CONTROL_REVISION | typeof NEUTRAL_TUNING_REVISION | typeof LEGACY_TUNING_REVISION | typeof PREVIOUS_TUNING_REVISION
  readonly allocation: PlayerStatAllocation
}

export function createPlayerTuning(value: unknown): PlayerTuning {
  if (!value || typeof value !== 'object') throw new TypeError('Invalid player tuning')
  const record = value as Record<string, unknown>
  if (record.revision !== FIXED_TUNING_REVISION && record.revision !== BRAKE_CONTROL_REVISION && record.revision !== NEUTRAL_TUNING_REVISION && record.revision !== LEGACY_TUNING_REVISION && record.revision !== PREVIOUS_TUNING_REVISION) throw new Error('Unknown garage tuning revision')
  const neutralBudget = record.revision === FIXED_TUNING_REVISION || record.revision === BRAKE_CONTROL_REVISION || record.revision === NEUTRAL_TUNING_REVISION
  const budget = neutralBudget ? PLAYER_STAT_BUDGET : LEGACY_PLAYER_STAT_BUDGET
  const allocation = createPlayerStatAllocation(record.allocation, budget)
  if (!neutralBudget &&
      PLAYER_ATTRIBUTES.reduce((sum, key) => sum + allocation[key], 0) !== LEGACY_PLAYER_STAT_BUDGET) {
    throw new RangeError('Legacy tuning requires a complete allocation')
  }
  return Object.freeze({ revision: record.revision, allocation })
}

/** A recorded null denotes stock physics; undefined denotes a legacy result without build metadata. */
export function decodeRecordedTuning(value: unknown): PlayerTuning | null | undefined {
  if (value === null) return null
  try { return createPlayerTuning(value) } catch { return undefined }
}
