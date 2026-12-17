import type { ApiConfig } from '../infrastructure/config.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { WEEKLY_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import { adjustedCupWeekAt, adjustedCupWindow } from '../../../../src/domain/race/cupCalendarAdjustment.js'
import type { CupEffectiveWindow } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { FIRST_PARTITIONED_CUP_WEEK, usesCupPartition } from './cupStorageLocation.js'
import { createCupRepository } from './cupPartitionRepository.js'
import { readPartitionedCupGate, type ObservedCupGate } from './cupPartitionSchedule.js'
import { readLegacyCupLifecycle } from './cupLifecycleStore.js'

const DAY_MS = 86_400_000
const WEEK_MS = 7 * DAY_MS
// Owner-confirmed boundary after the December 2026 legacy calendar adjustment.
// The first selected gate must agree with that boundary; it is not a feature flag.
export const FIRST_PARTITIONED_CUP_START = Date.UTC(2026, 11, 21)
export const PARTITION_PUBLICATION_BUFFER_MS = 300_000

function scheduleConflict(message: string): never {
  throw new HttpError(HTTP_STATUS.conflict, message)
}

export function naturalPartitionedWindow(week: number): CupEffectiveWindow {
  if (!usesCupPartition(week)) throw new Error('Historical Cup has no dedicated calendar window.')
  const startsAt = FIRST_PARTITIONED_CUP_START + (week - FIRST_PARTITIONED_CUP_WEEK) * DAY_MS
  return { startsAt, endsAt: startsAt + WEEK_MS }
}

function sameWindow(left: CupEffectiveWindow | undefined, right: CupEffectiveWindow): boolean {
  return left?.startsAt === right.startsAt && left.endsAt === right.endsAt
}

function validNaturalGate(gate: ObservedCupGate, week: number): boolean {
  const { effectiveWindow, incomingHandoff, outgoingHandoff, state } = gate.document
  const natural = naturalPartitionedWindow(week)
  return state.week === week &&
    effectiveWindow.startsAt === (incomingHandoff?.cutoff ?? natural.startsAt) &&
    effectiveWindow.endsAt === (outgoingHandoff?.cutoff ?? natural.endsAt) &&
    (!incomingHandoff || incomingHandoff.originalEnd === natural.startsAt) &&
    (!outgoingHandoff || outgoingHandoff.originalEnd === natural.endsAt)
}

/** Validate the explicit cutover boundary against observed historical evidence.
 * This is read-only validation of the owner-confirmed schedule, not a Strong
 * read substitute for historical score settlement or a new calendar writer. */
async function validateLegacyBoundary(config: ApiConfig, now: number) {
  const priorWeek = FIRST_PARTITIONED_CUP_WEEK - 7
  const calendar = await readLegacyCupLifecycle(config, WEEKLY_CUP_START)
  const adjustments = calendar?.state.calendarAdjustments ?? []
  const firstWindow = naturalPartitionedWindow(FIRST_PARTITIONED_CUP_WEEK)
  const priorWindow = adjustedCupWindow(adjustments, priorWeek)
  if (adjustments.some(anchor => anchor.week >= FIRST_PARTITIONED_CUP_WEEK) ||
      adjustedCupWeekAt(adjustments, now) !== priorWeek ||
      priorWindow?.endsAt !== firstWindow.startsAt ||
      !sameWindow(adjustedCupWindow(adjustments, FIRST_PARTITIONED_CUP_WEEK), firstWindow))
    scheduleConflict('Legacy calendar differs from the confirmed Cup storage boundary.')
}

/** Create-only schedule validation. A successor must follow an actual
 * selected predecessor. Early rollover is intentionally not inferred from
 * a timestamp or a partially written cross-partition operation. */
export async function requireNaturalPublicationWindow(config: ApiConfig, week: number, now: number): Promise<CupEffectiveWindow> {
  const window = naturalPartitionedWindow(week)
  if (!Number.isSafeInteger(now) || window.startsAt <= now + PARTITION_PUBLICATION_BUFFER_MS)
    scheduleConflict('Too close to Cup rollover, or the effective week has already started.')
  const repository = createCupRepository(config, week)
  if (await readPartitionedCupGate(repository, week)) scheduleConflict('A Cup selection already exists.')
  if (week === FIRST_PARTITIONED_CUP_WEEK) {
    await validateLegacyBoundary(config, now)
    return window
  }
  const previousWeek = week - 7
  const predecessor = await readPartitionedCupGate(createCupRepository(config, previousWeek), previousWeek)
  if (!predecessor || !validNaturalGate(predecessor, previousWeek) || predecessor.document.effectiveWindow.endsAt !== window.startsAt)
    scheduleConflict('The preceding Cup schedule is unavailable or has changed.')
  return window
}

/** Once the certified first gate exists, natural weekly identity no longer
 * needs a Strong read of legacy calendar state. No bundled selection is
 * created here, including when a later week has not been published. */
export async function partitionedNaturalWeekAt(config: ApiConfig, now: number): Promise<number | undefined> {
  if (now < FIRST_PARTITIONED_CUP_START) return
  const week = FIRST_PARTITIONED_CUP_WEEK
  const anchor = await readPartitionedCupGate(createCupRepository(config, week), week)
  if (!anchor) return
  if (!validNaturalGate(anchor, week) || anchor.document.incomingHandoff)
    throw new Error('Dedicated Cup calendar differs from the confirmed natural schedule.')
  const naturalWeek = week + 7 * Math.floor((now - FIRST_PARTITIONED_CUP_START) / WEEK_MS)
  const selected = naturalWeek === week ? anchor : await readPartitionedCupGate(createCupRepository(config, naturalWeek), naturalWeek)
  if (!selected) return naturalWeek
  if (!validNaturalGate(selected, naturalWeek)) throw new Error('Invalid dedicated Cup calendar selection.')
  const handoff = selected.document.outgoingHandoff
  return handoff && now >= handoff.cutoff ? naturalWeek + 7 : naturalWeek
}
