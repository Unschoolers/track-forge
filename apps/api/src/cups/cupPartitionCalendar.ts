import type { ApiConfig } from '../infrastructure/config.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { WEEKLY_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import { adjustedCupWeekAt, adjustedCupWindow } from '../../../../src/domain/race/cupCalendarAdjustment.js'
import type { CupEffectiveWindow } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { FIRST_PARTITIONED_CUP_WEEK, PARTITION_PUBLICATION_BUFFER_MS, usesCupPartition } from './cupStorageLocation.js'
import { createCupRepository } from './cupPartitionRepository.js'
import { readPartitionedCupGate, type ObservedCupGate } from './cupPartitionSchedule.js'
import { readLegacyCupLifecycle } from './cupLifecycleStore.js'

const DAY_MS = 86_400_000
const WEEK_MS = 7 * DAY_MS
// Owner-confirmed boundary after the December 2026 legacy calendar adjustment.
// The first selected gate must agree with that boundary; it is not a feature flag.
export const FIRST_PARTITIONED_CUP_START = Date.UTC(2026, 11, 21)
export { PARTITION_PUBLICATION_BUFFER_MS }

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
  if (state.week !== week || effectiveWindow.startsAt > natural.startsAt) return false
  const baseStart = incomingHandoff?.cutoff ?? effectiveWindow.startsAt
  const baseEnd = incomingHandoff && !incomingHandoff.cascade ? natural.endsAt : baseStart + WEEK_MS
  return effectiveWindow.startsAt === baseStart && effectiveWindow.endsAt === (outgoingHandoff?.cutoff ?? baseEnd) &&
    (!incomingHandoff || incomingHandoff.cascade || incomingHandoff.originalEnd === natural.startsAt) &&
    (!outgoingHandoff || outgoingHandoff.originalEnd === baseEnd)
}

/** Validate the explicit cutover boundary against observed historical evidence.
 * This is read-only validation of the owner-confirmed schedule. The old
 * calendar is not the mutation authority for dedicated Cup weeks. */
async function validateLegacyBoundary(config: ApiConfig, now: number) {
  const priorWeek = FIRST_PARTITIONED_CUP_WEEK - 7
  const calendar = await readLegacyCupLifecycle(config, WEEKLY_CUP_START, 'current')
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
  const natural = naturalPartitionedWindow(week)
  if (!Number.isSafeInteger(now)) scheduleConflict('Invalid Cup publication time.')
  if (week === FIRST_PARTITIONED_CUP_WEEK) {
    await requireEmptySlot(config, week)
    assertFutureWindow(natural, now)
    await validateLegacyBoundary(config, now)
    return natural
  }
  const window = await requireUnselectedSuccessorWindow(config, week)
  assertFutureWindow(window, now)
  return window
}

async function requireEmptySlot(config: ApiConfig, week: number) {
  const repository = createCupRepository(config, week)
  if (await readPartitionedCupGate(repository, week)) scheduleConflict('A Cup selection already exists.')
}

/** Owner publication and automatic rotation share exactly the same predecessor checks. */
export async function requireUnselectedSuccessorWindow(config: ApiConfig, week: number): Promise<CupEffectiveWindow> {
  await requireEmptySlot(config, week)
  const previousWeek = week - 7
  const predecessor = await readPartitionedCupGate(createCupRepository(config, previousWeek), previousWeek)
  if (!predecessor || !validNaturalGate(predecessor, previousWeek) ||
      (predecessor.document.outgoingHandoff && !predecessor.document.handoffAcknowledged))
    scheduleConflict('The preceding Cup schedule is unavailable or has changed.')
  await requireCompletedIncomingCascade(config, predecessor)
  return followingWindow(predecessor, week)
}

/** Later edits and publication must wait for the originating cascade, not just
 * the immediate predecessor (which may itself have been moved). */
export async function requireCompletedIncomingCascade(config: ApiConfig, gate: ObservedCupGate): Promise<void> {
  const incoming = gate.document.incomingHandoff
  if (!incoming?.cascade) return
  const week = incoming.cascadeOrigin ?? incoming.week
  const root = await readPartitionedCupGate(createCupRepository(config, week), week)
  if (!root?.document.outgoingHandoff?.cascade || !root.document.handoffAcknowledged)
    scheduleConflict('Previous calendar shift is still recovering.')
}

function assertFutureWindow(window: CupEffectiveWindow, now: number) {
  if (window.startsAt <= now + PARTITION_PUBLICATION_BUFFER_MS)
    scheduleConflict('Too close to Cup rollover, or the effective week has already started.')
}

function followingWindow(previous: ObservedCupGate, week: number): CupEffectiveWindow {
  const { effectiveWindow, outgoingHandoff } = previous.document
  const startsAt = effectiveWindow.endsAt
  return { startsAt, endsAt: outgoingHandoff && !outgoingHandoff.cascade ? naturalPartitionedWindow(week).endsAt : startsAt + WEEK_MS }
}

const MAX_CALENDAR_SEARCH = 64

/** Project a forecast from the most recent selected predecessor. Discovery
 * does not authorize a mutation; the actual partition gate remains decisive. */
export async function projectedPartitionedWindow(config: ApiConfig, week: number): Promise<CupEffectiveWindow> {
  for (let step = 0; step < MAX_CALENDAR_SEARCH; step++) {
    const candidate = week - step * 7
    if (!usesCupPartition(candidate)) return naturalPartitionedWindow(week)
    const observed = await readPartitionedCupGate(createCupRepository(config, candidate), candidate)
    if (!observed) continue
    if (!validNaturalGate(observed, candidate)) throw new Error('Invalid dedicated Cup calendar selection.')
    if (candidate === week) return observed.document.effectiveWindow
    const next = followingWindow(observed, candidate + 7)
    if (step === 1) return next
    const startsAt = next.endsAt + (step - 2) * WEEK_MS
    return { startsAt, endsAt: startsAt + WEEK_MS }
  }
  throw new Error('Dedicated Cup calendar forecast exceeds its search horizon.')
}

/** Once the certified first gate exists, natural weekly identity no longer
 * depends on legacy calendar state. No bundled selection is
 * created here, including when a later week has not been published. */
export async function partitionedNaturalWeekAt(config: ApiConfig, now: number): Promise<number | undefined> {
  if (now < FIRST_PARTITIONED_CUP_START) return
  const week = FIRST_PARTITIONED_CUP_WEEK
  const anchor = await readPartitionedCupGate(createCupRepository(config, week), week)
  if (!anchor) return
  if (!validNaturalGate(anchor, week) || anchor.document.incomingHandoff || anchor.document.effectiveWindow.startsAt !== FIRST_PARTITIONED_CUP_START)
    throw new Error('Dedicated Cup calendar differs from the confirmed natural schedule.')
  const naturalWeek = week + 7 * Math.floor((now - FIRST_PARTITIONED_CUP_START) / WEEK_MS)
  for (let step = 0; step < MAX_CALENDAR_SEARCH; step++) {
    const candidate = naturalWeek + step * 7
    const window = candidate === week ? anchor.document.effectiveWindow : await projectedPartitionedWindow(config, candidate)
    if (now < window.endsAt) return candidate
  }
  throw new Error('Dedicated Cup calendar rollover exceeds its search horizon.')
}
