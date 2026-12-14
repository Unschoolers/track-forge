import { isWeeklyCupId } from './cupLeaderboard.js'
import type { WeeklyCupConfiguration } from './weeklyCupConfiguration.js'

// Verified by the protected Play release promotion against the signed build source.
export const CUP_ADVANCE_CLIENT_CONTRACT = 1

type Selection = Pick<WeeklyCupConfiguration, 'revision' | 'snapshot'>

export interface CupScheduleSlot {
  readonly week: number
  readonly revision: string
  readonly startsAt: number
  readonly endsAt: number
}

/** Scheduling metadata is separate from the immutable practiced ruleset. */
export interface EarlyCupAdvance {
  readonly schemaVersion: 1
  readonly previous: CupScheduleSlot
  readonly next: CupScheduleSlot
}

function slot(selection: Selection, startsAt: number, endsAt: number): CupScheduleSlot {
  return { week: selection.snapshot.week, revision: selection.revision, startsAt, endsAt }
}

function validSelection(selection: Selection): boolean {
  return isWeeklyCupId(selection.snapshot.week) && /^[a-f0-9]{64}$/.test(selection.revision)
}

/** Plan an adjacent-week advance. The server supplies the actual commit time;
 * the previously selected ruleset, leaderboard identity and future end date stay intact.
 * The caller must authorize and serialize admission before committing anything. */
export function planEarlyCupAdvance(current: Selection, next: Selection, now: number): EarlyCupAdvance | undefined {
  const before = current.snapshot, after = next.snapshot
  if (!validSelection(current) || !validSelection(next) || after.week !== before.week + 7 ||
      before.endsAt !== after.startsAt || !Number.isSafeInteger(now) ||
      now <= before.startsAt || now >= before.endsAt) return undefined
  return {
    schemaVersion: 1,
    previous: slot(current, before.startsAt, now),
    next: slot(next, now, after.endsAt),
  }
}

/** Half-open intervals prevent both Cups admitting results at the cutoff. */
export function cupScheduleContains(slot: CupScheduleSlot, now: number): boolean {
  return Number.isSafeInteger(now) && now >= slot.startsAt && now < slot.endsAt
}
