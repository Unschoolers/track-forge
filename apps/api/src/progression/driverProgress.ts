import { MAX_HISTORY_RACES } from '../../../../src/domain/progression/progressionHistory.js'
import { beatsGhost } from '../../../../src/domain/track/creatorGhostChallenge.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { randomUUID } from 'node:crypto'
import { driverRaceAward, emptyTrackMastery, legacyDriverLevel, hasDriverMasteryCapacity, masteryObjectiveStates, validDriverCourse, type DriverProgressSnapshot, type DriverXpBreakdown, type GhostMasteryReason, type TrackMastery } from '../../../../src/domain/progression/driverXp.js'
import type { PlayerTuning } from '../../../../src/domain/race/playerTuningContract.js'
import type { CarId } from '../../../../src/domain/carId.js'
import type { DifficultyId, GhostOrigin } from '../../../../src/domain/race/ghostRaceConditions.js'
import { HttpError } from '../http/httpError.js'

export const DRIVER_SESSION_MS = 30 * 60_000
export const MAX_RECENT_RECEIPTS = MAX_HISTORY_RACES
export const DRIVER_XP_HOURLY_LIMIT = 2000
const HOUR_MS = 3600_000
const MAX_DRIVER_SESSION_MS = 8 * HOUR_MS
const DRIVER_SESSION_DURATION_FACTOR = 5
const DRIVER_SESSION_GRACE_MS = 5 * 60_000

interface DriverXpRateEntry { readonly at: number; readonly xp: number }

/** Trusted course resolution and setup are supplied by the authenticated start
 * handler. Never accept a client-selected mastery entitlement. */
export interface DriverRaceSetup {
  readonly course: string
  readonly tuningUsed?: PlayerTuning | null
  readonly masteryEligible: boolean
  readonly car: CarId
  readonly difficulty: DifficultyId
  readonly mode: 'normal' | 'ghost' | 'time-trial'
  readonly personalGhost: boolean
  readonly ghostOrigin?: GhostOrigin
  readonly ghostTime?: number
  readonly personalGhostTime?: number
  readonly minimumElapsedMs?: number
}

export interface DriverRaceTicket extends DriverRaceSetup {
  readonly id: string
  readonly issuedAt: number
  readonly expiresAt: number
}

export interface DriverFinish {
  readonly elapsedMs: number
  readonly playerTime?: number
  readonly competitiveWin: boolean
  readonly recoveryFree: boolean
  readonly ghostBeaten: boolean
}

interface DriverReceiptDetails {
  readonly at: number
  readonly course: string
  readonly car: CarId
  readonly difficulty: DifficultyId
  readonly mode: DriverRaceSetup['mode']
  readonly personalGhost: boolean
  readonly ghostOrigin?: GhostOrigin
  readonly ghostTime?: number
  readonly personalGhostTime?: number
  readonly playerTime: number
  readonly elapsedMs: number
  readonly competitiveWin: boolean
  readonly recoveryFree: boolean
  readonly ghostBeaten: boolean
  readonly ghostMastery: GhostMasteryReason
  readonly masteryBefore: ReturnType<typeof masteryObjectiveStates>
  readonly masteryAfter: ReturnType<typeof masteryObjectiveStates>
}

export interface DriverReceipt {
  readonly details?: DriverReceiptDetails
  readonly breakdown?: DriverXpBreakdown & { readonly hourlyWithheld: number }
  readonly raceId: string
  readonly xp: number
  readonly newStars: number
  readonly totalXp: number
}

export interface DriverProgress extends DriverProgressSnapshot {
  readonly active?: DriverRaceTicket
  readonly receipts: readonly DriverReceipt[]
  readonly rateEntries?: readonly DriverXpRateEntry[]
}

export function emptyDriverProgress(): DriverProgress {
  return { totalXp: 0, mastery: {}, receipts: [], legacyReactionLevel: 0 }
}

/** Capture the old entitlement once, before any XP can be earned on the new curve. */
export function preserveLegacyReactions(progress: DriverProgress): DriverProgress {
  return progress.legacyReactionLevel === undefined
    ? { ...progress, legacyReactionLevel: legacyDriverLevel(progress.totalXp) }
    : progress
}

export function publicDriverProgress(progress: DriverProgress): DriverProgressSnapshot {
  return { totalXp: progress.totalXp, mastery: progress.mastery,
    ...(progress.driftMastery === undefined ? {} : { driftMastery: progress.driftMastery }),
    ...(progress.giftedReactionIds === undefined ? {} : { giftedReactionIds: progress.giftedReactionIds }),
    legacyReactionLevel: preserveLegacyReactions(progress).legacyReactionLevel ?? 0,
    ...(progress.claimedLevels === undefined ? {} : { claimedLevels: progress.claimedLevels }) }
}

export function issueDriverRace(progress: DriverProgress, setup: DriverRaceSetup, now: number): DriverProgress {
  if (!setup.masteryEligible) throw new HttpError(HTTP_STATUS.badRequest, 'Course is not eligible for Career XP.')
  if (!validDriverCourse(setup.course)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid course identity.')
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('Invalid race authorization time.')
  // Allow slower driving plus countdown and submission time on longer races.
  const durationMs = (setup.minimumElapsedMs ?? 0) * DRIVER_SESSION_DURATION_FACTOR + DRIVER_SESSION_GRACE_MS
  const lifetimeMs = Math.min(MAX_DRIVER_SESSION_MS, Math.max(DRIVER_SESSION_MS, durationMs))
  return { ...preserveLegacyReactions(progress), active: { ...setup, id: randomUUID(), issuedAt: now, expiresAt: now + lifetimeMs } }
}

/** Read-only receipt lookup for reconciliation. It cannot create XP. */
export function driverReceipt(progress: DriverProgress, raceId: string): DriverReceipt | undefined {
  return progress.receipts.find(receipt => receipt.raceId === raceId)
}

function validGhostWin(ticket: DriverRaceTicket, finish: DriverFinish): boolean {
  if (ticket.mode !== 'ghost') return false
  if (ticket.personalGhost) return true
  const { ghostOrigin, ghostTime, personalGhostTime } = ticket
  return ghostOrigin === 'creator' && ghostTime !== undefined && personalGhostTime !== undefined &&
    finish.playerTime !== undefined && Math.ceil(finish.playerTime * 1000) === finish.elapsedMs &&
    beatsGhost(finish.playerTime, ghostTime) && beatsGhost(finish.playerTime, personalGhostTime)
}

function validateFinish(ticket: DriverRaceTicket, finish: DriverFinish, now: number): void {
  if (now < ticket.issuedAt || now >= ticket.expiresAt) throw new HttpError(HTTP_STATUS.conflict, 'XP race authorization expired.')
  // The server clock bounds the claimed simulation time. This is a sanity
  // check, not a replay verification or proof of continuous connectivity.
  if (!Number.isSafeInteger(finish.elapsedMs) || finish.elapsedMs < (ticket.minimumElapsedMs ?? 10_000) || finish.elapsedMs > now - ticket.issuedAt)
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid race duration.')
  if (finish.competitiveWin && ticket.mode !== 'normal') throw new HttpError(HTTP_STATUS.badRequest, 'Invalid competitive win.')
  if (finish.ghostBeaten && !validGhostWin(ticket, finish))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid personal ghost result.')
}

function ghostMasteryReason(ticket: DriverRaceTicket, finish: DriverFinish, previous: TrackMastery, eligible: boolean): GhostMasteryReason {
  if (ticket.mode !== 'ghost') return 'not-ghost-race'
  if (!ticket.personalGhost && ticket.personalGhostTime === undefined) return 'non-personal-or-unknown-origin'
  if (!finish.ghostBeaten) return 'not-beaten'
  if (previous.beatPersonalGhost) return 'already-mastered'
  return eligible ? 'awarded' : 'mastery-limit'
}

function receiptDetails(ticket: DriverRaceTicket, finish: DriverFinish, now: number,
  mastery: { before: TrackMastery; after: TrackMastery; eligible: boolean }): DriverReceiptDetails {
  const { course, car, difficulty, mode, personalGhost, ghostOrigin, ghostTime } = ticket
  return { at: now, course, car, difficulty, mode, personalGhost,
    ...(ghostOrigin ? { ghostOrigin } : {}), ...(ghostTime !== undefined ? { ghostTime } : {}),
    ...(ticket.personalGhostTime !== undefined ? { personalGhostTime: ticket.personalGhostTime } : {}),
    playerTime: finish.playerTime ?? finish.elapsedMs / 1000, elapsedMs: finish.elapsedMs,
    competitiveWin: finish.competitiveWin, recoveryFree: finish.recoveryFree, ghostBeaten: finish.ghostBeaten,
    ghostMastery: ghostMasteryReason(ticket, finish, mastery.before, mastery.eligible),
    masteryBefore: masteryObjectiveStates(mastery.before), masteryAfter: masteryObjectiveStates(mastery.after) }
}

function sameFinish(receipt: DriverReceipt, finish: DriverFinish): boolean {
  const saved = receipt.details
  return !!saved && saved.elapsedMs === finish.elapsedMs &&
    saved.playerTime === (finish.playerTime ?? finish.elapsedMs / 1000) &&
    saved.competitiveWin === finish.competitiveWin && saved.recoveryFree === finish.recoveryFree &&
    saved.ghostBeaten === finish.ghostBeaten
}

/** Commit the returned state with an ETag. The active ticket, XP and receipt
 * change atomically. A matching retained receipt makes a retry read-only. */
export function finishDriverRace(progress: DriverProgress, raceId: string, finish: DriverFinish, now: number): DriverProgress {
  const existing = driverReceipt(progress, raceId)
  if (existing) {
    if (!sameFinish(existing, finish)) throw new HttpError(HTTP_STATUS.conflict, 'XP race finish facts changed.')
    return progress
  }
  const ticket = progress.active
  if (!ticket || ticket.id !== raceId) throw new HttpError(HTTP_STATUS.conflict, 'No active XP race authorization.')
  validateFinish(ticket, finish, now)
  const previous = progress.mastery[ticket.course]
  const eligible = ticket.masteryEligible && (previous !== undefined || hasDriverMasteryCapacity(progress))
  const before = previous ?? emptyTrackMastery()
  const award = driverRaceAward(before, {
    car: ticket.car, competitiveWin: finish.competitiveWin, hardDifficulty: ticket.difficulty === 'hard',
    recoveryFree: finish.recoveryFree, beatPersonalGhost: finish.ghostBeaten,
  })
  const newStars = eligible ? award.newStars : 0
  const masteryXp = eligible ? award.masteryBonus : 0
  const rateEntries = (progress.rateEntries ?? []).filter(entry => entry.at > now - HOUR_MS)
  const remaining = Math.max(0, DRIVER_XP_HOURLY_LIMIT - rateEntries.reduce((sum, entry) => sum + entry.xp, 0))
  const repeatableXp = Math.min(award.xp - award.masteryBonus, remaining)
  if (repeatableXp) rateEntries.push({ at: now, xp: repeatableXp })
  const xp = masteryXp + repeatableXp
  const totalXp = progress.totalXp + xp
  if (!Number.isSafeInteger(totalXp)) throw new HttpError(HTTP_STATUS.conflict, 'Lifetime XP limit reached.')
  const breakdown = { ...award.breakdown, masteryStars: eligible ? award.breakdown.masteryStars : 0,
    fullMastery: eligible ? award.breakdown.fullMastery : 0, hourlyWithheld: award.xp - award.masteryBonus - repeatableXp }
  const receipt: DriverReceipt = { raceId, xp, newStars, totalXp, breakdown,
    details: receiptDetails(ticket, finish, now, { before, after: eligible ? award.mastery : before, eligible }) }
  return { ...publicDriverProgress(progress), rateEntries, totalXp, mastery: eligible ? { ...progress.mastery, [ticket.course]: award.mastery } : progress.mastery,
    receipts: [...progress.receipts, receipt].slice(-MAX_RECENT_RECEIPTS) }
}
