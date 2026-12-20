import { isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { cupWeekPartition } from './historicalCupManifest.js'

// Immutable storage epoch, not a feature flag or a date-based runtime toggle.
// Revised before competitive cutover: week 20808 was advanced to Dec 14 and
// remains legacy. Red Fury (nominal Dec 28, effective Dec 21) is the first new week.
export const FIRST_PARTITIONED_CUP_WEEK = 20815
export const PARTITION_PUBLICATION_BUFFER_MS = 300_000

export function usesCupPartition(week: number): boolean {
  if (!isWeeklyCupId(week)) throw new Error('Invalid Cup storage week.')
  return week >= FIRST_PARTITIONED_CUP_WEEK
}

export function cupPartitionId(week: number): string {
  if (!usesCupPartition(week)) throw new Error('Historical Cup belongs to legacy storage.')
  return cupWeekPartition(week)
}

/** Phase 1 has no competitive storage adapter for the new epoch yet. */
export function requireLegacyCupCompetition(week: number): void {
  if (usesCupPartition(week))
    throw new HttpError(HTTP_STATUS.conflict, 'This Cup is awaiting the dedicated storage cutover.')
}
