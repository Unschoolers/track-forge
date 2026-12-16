import { createHash } from 'node:crypto'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import { HttpError } from '../../http/httpError.js'
import { MAX_RECENT_RECEIPTS, type DriverProgress, type DriverReceipt, type DriverRaceSetup, type DriverRaceTicket } from '../../progression/driverProgress.js'

const PAGE_SIZE = 25
const VERSION = 1

export interface RaceFilters {
  readonly course?: string
  readonly mode?: DriverRaceSetup['mode']
}

function summary(receipt: DriverReceipt) {
  const details = receipt.details
  return {
    status: 'confirmed' as const, raceId: receipt.raceId, xp: receipt.xp, newStars: receipt.newStars,
    ...(details ? { at: details.at, course: details.course, car: details.car, difficulty: details.difficulty, mode: details.mode } : {}),
  }
}

function objectives(value: NonNullable<DriverReceipt['details']>['masteryBefore']) {
  return { win: value.win, hard: value.hard, clean: value.clean, ghost: value.ghost, allCars: value.allCars }
}

function rewardBreakdown(value: NonNullable<DriverReceipt['breakdown']>) {
  return { finish: value.finish, win: value.win, hardWin: value.hardWin, cleanFinish: value.cleanFinish,
    beatPersonalGhost: value.beatPersonalGhost, masteryStars: value.masteryStars, fullMastery: value.fullMastery,
    hourlyWithheld: value.hourlyWithheld }
}

function finishEvidence(value: NonNullable<DriverReceipt['details']>) {
  return {
    playerTime: value.playerTime, elapsedMs: value.elapsedMs, competitiveWin: value.competitiveWin,
    recoveryFree: value.recoveryFree, ghostBeaten: value.ghostBeaten, personalGhost: value.personalGhost,
    ghostOrigin: value.ghostOrigin, ghostTime: value.ghostTime, personalGhostTime: value.personalGhostTime,
    ghostMastery: value.ghostMastery, masteryBefore: objectives(value.masteryBefore), masteryAfter: objectives(value.masteryAfter),
  }
}

function authorization(ticket: DriverRaceTicket, now: number) {
  return {
    status: now >= ticket.expiresAt ? 'authorization-expired' as const : 'authorization-active' as const,
    issuedAt: ticket.issuedAt, expiresAt: ticket.expiresAt, course: ticket.course, car: ticket.car,
    difficulty: ticket.difficulty, mode: ticket.mode, personalGhost: ticket.personalGhost,
    ghostOrigin: ticket.ghostOrigin, ghostTime: ticket.ghostTime, personalGhostTime: ticket.personalGhostTime,
  }
}

function matches(receipt: DriverReceipt, filters: RaceFilters): boolean {
  return (!filters.course || receipt.details?.course === filters.course) &&
    (!filters.mode || receipt.details?.mode === filters.mode)
}

/** Cursor is a snapshot fingerprint, not an account identifier or a ticket.
 * Only one continuation page is necessary for the bounded receipt window. */
function fingerprint(owner: string, filters: RaceFilters, receipts: readonly DriverReceipt[]): string {
  return createHash('sha256').update(JSON.stringify([owner, filters.course, filters.mode, receipts.map(item => item.raceId)])).digest('hex')
}

export function listRaceEvidence(progress: DriverProgress | undefined, request: RaceFilters & { owner: string; cursor?: string }, now: number) {
  const retained = progress?.receipts ?? []
  const matching = retained.filter(receipt => matches(receipt, request)).reverse()
  const next = fingerprint(request.owner, request, retained)
  if (request.cursor !== undefined && (request.cursor !== next || matching.length <= PAGE_SIZE))
    throw new HttpError(HTTP_STATUS.conflict, 'Race history changed. Refresh the list.')
  const start = request.cursor === undefined ? 0 : PAGE_SIZE
  const active = progress?.active
  return {
    version: VERSION, source: 'career-receipts', retentionLimit: MAX_RECENT_RECEIPTS, retainedCount: retained.length,
    matchingCount: matching.length, receipts: matching.slice(start, start + PAGE_SIZE).map(summary),
    nextCursor: start === 0 && matching.length > PAGE_SIZE ? next : null,
    authorization: active ? authorization(active, now) : null,
  }
}

/** A receipt confirms the committed award, not independent replay verification. */
export function raceEvidence(progress: DriverProgress | undefined, raceId: string, now: number) {
  const receipt = progress?.receipts.find(item => item.raceId === raceId)
  if (receipt) {
    return {
      version: VERSION, source: 'career-receipt', verification: 'authorization-and-sanity-check',
      ...summary(receipt), totalXp: receipt.totalXp,
      breakdown: receipt.breakdown ? rewardBreakdown(receipt.breakdown) : null,
      finish: receipt.details ? finishEvidence(receipt.details) : null,
    }
  }
  const active = progress?.active
  if (active?.id === raceId) return { version: VERSION, source: 'career-authorization', ...authorization(active, now) }
  return { version: VERSION, source: 'career-receipts', status: 'not-recorded' as const }
}
