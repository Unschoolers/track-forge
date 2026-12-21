import { MAX_CUP_ROUNDS } from '../../../../src/domain/race/cupLineup.js'
import { MAX_VERIFIED_CUP_RESTARTS, MAX_VERIFIED_CUP_STARTS } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS } from '../http/httpStatus.js'

// Upper bound for proof inventory and legacy data checks. Actual play is
// bounded by the ordered rounds, the start count and each run's retries.
export const MAX_OFFICIAL_CUP_SESSIONS = MAX_VERIFIED_CUP_STARTS * (MAX_CUP_ROUNDS + MAX_VERIFIED_CUP_RESTARTS)
const LEGACY_SESSION_LIMIT = 48

export function requireCupStart(startsUsed: number): void {
  if (startsUsed >= MAX_VERIFIED_CUP_STARTS)
    throw new HttpError(HTTP_STATUS.conflict, 'No Cup starts remaining.')
}

export function cupAllowances(startsUsed: number, retriesUsed: number, rounds: number, issuedCount: number) {
  const remainingStarts = Math.max(0, MAX_VERIFIED_CUP_STARTS - startsUsed)
  const remainingRestarts = MAX_VERIFIED_CUP_RESTARTS - retriesUsed
  // Older clients reject values above 48 and use this field to gate Race again.
  const sessions = MAX_VERIFIED_CUP_STARTS * (rounds + MAX_VERIFIED_CUP_RESTARTS) - issuedCount
  const remainingSessions = remainingStarts === 0 ? 0 : Math.min(LEGACY_SESSION_LIMIT, Math.max(0, sessions))
  return { remainingStarts, remainingRestarts, remainingSessions }
}
