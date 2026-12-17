import { isDigest } from '../tracks/trackBackup.js'

export type DeletionCheckpoint = { stage: number; cursor?: string; recordBoard?: string }
// Numeric stages are a persisted contract; existing positions must never change.
export const DELETION_STAGE_COUNT = 11
export const CUP_STAGE = 1
export const RECORD_STAGE = 2

export function validDeletionCheckpoint(value: unknown): value is DeletionCheckpoint {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const { stage, cursor, recordBoard } = value as Record<string, unknown>
  if (typeof stage !== 'number' || !Number.isSafeInteger(stage) || stage < 0 || stage >= DELETION_STAGE_COUNT) return false
  if (stage === CUP_STAGE) return recordBoard === undefined &&
    (cursor === undefined || typeof cursor === 'string' && cursor.length > 0 && cursor.length <= 1023)
  if (stage === RECORD_STAGE) return cursor === undefined && (recordBoard === undefined || isDigest(recordBoard))
  return cursor === undefined && recordBoard === undefined
}

