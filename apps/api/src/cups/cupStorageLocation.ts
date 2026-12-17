import { isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import { cupWeekPartition } from './historicalCupManifest.js'

// Immutable storage epoch, not a feature flag or a date-based runtime toggle.
// Dec 21 2026 is the next nominal week; Red Fury (Dec 28) is also included.
export const FIRST_PARTITIONED_CUP_WEEK = 20808

export function usesCupPartition(week: number): boolean {
  if (!isWeeklyCupId(week)) throw new Error('Invalid Cup storage week.')
  return week >= FIRST_PARTITIONED_CUP_WEEK
}

export function cupPartitionId(week: number): string {
  if (!usesCupPartition(week)) throw new Error('Historical Cup belongs to legacy storage.')
  return cupWeekPartition(week)
}
