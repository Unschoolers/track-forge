import { randomUUID } from 'node:crypto'
import { driverRaceAward, emptyTrackMastery, MAX_DRIVER_MASTERY_COURSES, validDriverCourse, type DriverProgressSnapshot } from '../../../src/domain/progression/driverXp.js'
import type { CarId } from '../../../src/domain/carId.js'
import type { DifficultyId } from '../../../src/domain/race/ghostRaceConditions.js'
import { HttpError } from './http.js'

export const DRIVER_SESSION_MS = 30 * 60_000
const MAX_RECENT_RECEIPTS = 32

/** Trusted course resolution and setup are supplied by the authenticated start
 * handler. Never accept a client-selected mastery entitlement. */
export interface DriverRaceSetup {
  readonly course: string
  readonly masteryEligible: boolean
  readonly car: CarId
  readonly difficulty: DifficultyId
  readonly mode: 'normal' | 'ghost' | 'time-trial'
  readonly personalGhost: boolean
}

export interface DriverRaceTicket extends DriverRaceSetup {
  readonly id: string
  readonly issuedAt: number
  readonly expiresAt: number
}

export interface DriverFinish {
  readonly elapsedMs: number
  readonly competitiveWin: boolean
  readonly recoveryFree: boolean
  readonly ghostBeaten: boolean
}

export interface DriverReceipt {
  readonly raceId: string
  readonly xp: number
  readonly newStars: number
  readonly totalXp: number
}

export interface DriverProgress extends DriverProgressSnapshot {
  readonly active?: DriverRaceTicket
  readonly receipts: readonly DriverReceipt[]
}

export function emptyDriverProgress(): DriverProgress {
  return { totalXp: 0, mastery: {}, receipts: [] }
}

export function publicDriverProgress(progress: DriverProgress): DriverProgressSnapshot {
  return { totalXp: progress.totalXp, mastery: progress.mastery,
    ...(progress.claimedLevels === undefined ? {} : { claimedLevels: progress.claimedLevels }) }
}

export function issueDriverRace(progress: DriverProgress, setup: DriverRaceSetup, now: number): DriverProgress {
  if (!validDriverCourse(setup.course)) throw new HttpError(400, 'Invalid course identity.')
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('Invalid race authorization time.')
  return { ...progress, active: { ...setup, id: randomUUID(), issuedAt: now, expiresAt: now + DRIVER_SESSION_MS } }
}

/** Read-only receipt lookup for reconciliation. It cannot create XP. */
export function driverReceipt(progress: DriverProgress, raceId: string): DriverReceipt | undefined {
  return progress.receipts.find(receipt => receipt.raceId === raceId)
}

function validateFinish(ticket: DriverRaceTicket, finish: DriverFinish, now: number): void {
  if (now < ticket.issuedAt || now >= ticket.expiresAt) throw new HttpError(409, 'XP race authorization expired.')
  // The server clock bounds the claimed simulation time. This is a sanity
  // check, not a replay verification or proof of continuous connectivity.
  if (!Number.isSafeInteger(finish.elapsedMs) || finish.elapsedMs <= 0 || finish.elapsedMs > now - ticket.issuedAt)
    throw new HttpError(400, 'Invalid race duration.')
  if (finish.competitiveWin && ticket.mode !== 'normal') throw new HttpError(400, 'Invalid competitive win.')
  if (finish.ghostBeaten && (ticket.mode !== 'ghost' || !ticket.personalGhost))
    throw new HttpError(400, 'Invalid personal ghost result.')
}

/** Commit the returned state with an ETag. The active ticket is consumed in the
 * same replacement as its receipt and award, so concurrent finishes cannot
 * increase XP twice. Retry reconciliation must use driverReceipt instead. */
export function finishDriverRace(progress: DriverProgress, raceId: string, finish: DriverFinish, now: number): DriverProgress {
  const ticket = progress.active
  if (!ticket || ticket.id !== raceId) throw new HttpError(409, 'No active XP race authorization.')
  validateFinish(ticket, finish, now)
  const previous = progress.mastery[ticket.course]
  const eligible = ticket.masteryEligible && (previous !== undefined || Object.keys(progress.mastery).length < MAX_DRIVER_MASTERY_COURSES)
  const award = driverRaceAward(previous ?? emptyTrackMastery(), {
    car: ticket.car, competitiveWin: finish.competitiveWin, hardDifficulty: ticket.difficulty === 'hard',
    recoveryFree: finish.recoveryFree, beatPersonalGhost: finish.ghostBeaten,
  })
  const newStars = eligible ? award.newStars : 0
  const xp = eligible ? award.xp : award.xp - award.masteryBonus
  const totalXp = progress.totalXp + xp
  if (!Number.isSafeInteger(totalXp)) throw new HttpError(409, 'Lifetime XP limit reached.')
  const receipt = { raceId, xp, newStars, totalXp }
  return { ...publicDriverProgress(progress), totalXp, mastery: eligible ? { ...progress.mastery, [ticket.course]: award.mastery } : progress.mastery,
    receipts: [...progress.receipts, receipt].slice(-MAX_RECENT_RECEIPTS) }
}
