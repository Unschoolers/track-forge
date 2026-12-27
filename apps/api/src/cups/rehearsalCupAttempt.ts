import { MAX_VERIFIED_CUP_RESTARTS } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { RaceProofSession } from '../verification/replayVerification.js'
import { sameCupPlayerTuning } from '../verification/replayContract.js'
import type { CupAttempt } from './cupAttempt.js'
import { cupAllowances, MAX_OFFICIAL_CUP_SESSIONS } from './cupAttemptLimits.js'
import { verifiedCupRoundTimeMs } from './cupVerifiedScore.js'

export interface RehearsalCupRound {
  readonly sessionId: string
  readonly fingerprint: string
  readonly timeMicros: number
}

export interface RehearsalCupAttempt {
  readonly attempt: CupAttempt
  readonly rounds: readonly RehearsalCupRound[]
  readonly issuedCount: number
  readonly startsUsed?: number
  readonly restartsUsed: number
  readonly roundIssued?: true
  readonly session?: RaceProofSession
  readonly abandoned?: true
  readonly previousAttemptId?: string
  readonly replacedSessionId?: string
}

export function cupConflict(message: string): never {
  throw new HttpError(HTTP_STATUS.conflict, message)
}

export function rehearsalStartsUsed(row: RehearsalCupAttempt): number {
  // Existing rehearsals retain only the immediately preceding attempt ID.
  return row.startsUsed ?? (1 + (row.previousAttemptId ? 1 : 0))
}

function rehearsalStatus(row: RehearsalCupAttempt, now: number) {
  if (row.abandoned) return 'abandoning'
  if (row.rounds.length === row.attempt.rounds.length) return 'complete'
  if (now >= row.attempt.endsAt) return 'closed'
  return row.session && now < row.session.expiresAt ? 'issued' : 'ready'
}

export function rehearsalCupView(row: RehearsalCupAttempt | undefined, now: number) {
  if (!row) return null
  const { attempt, session } = row
  const status = rehearsalStatus(row, now)
  const publicSession = session && status === 'issued' ? {
    sessionId: session.sessionId, trackId: session.trackId, revision: session.revision,
    physicsVersion: session.physicsVersion, setup: session.setup, issuedAt: session.issuedAt, expiresAt: session.expiresAt,
  } : undefined
  return { status, week: attempt.week, revision: attempt.revision, attemptId: attempt.id,
    physicsVersion: attempt.physicsVersion, endsAt: attempt.endsAt, roundCount: attempt.rounds.length,
    ...(attempt.playerTuning ? { playerTuning: attempt.playerTuning } : {}),
    roundTimesMs: row.rounds.map(round => verifiedCupRoundTimeMs(round.timeMicros)),
    ...cupAllowances(rehearsalStartsUsed(row), row.restartsUsed, attempt.rounds.length, row.issuedCount),
    roundRestartRequired: Boolean(row.roundIssued || session), ...(publicSession ? { session: publicSession } : {}) }
}

function reuseRehearsalSession(row: RehearsalCupAttempt, now: number, replaceId?: string): boolean {
  const active = Boolean(row.session && now < row.session.expiresAt)
  if (!replaceId) return active
  if (row.replacedSessionId === replaceId && active) return true
  if (row.session?.sessionId !== replaceId) return cupConflict('Cup round session changed.')
  return false
}

function requireRehearsalSessionIdentity(row: RehearsalCupAttempt, session: RaceProofSession, now: number): void {
  const cup = session.setup.cup
  if (session.userId !== row.attempt.userId || !cup || cup.attemptId !== row.attempt.id ||
      cup.roundIndex !== row.rounds.length || session.issuedAt !== now ||
      !sameCupPlayerTuning(row.attempt.playerTuning, session.setup.playerTuning))
    cupConflict('Cup round changed.')
}

export function issueRehearsalCupRound(row: RehearsalCupAttempt, session: RaceProofSession, now: number, replaceId?: string) {
  if (row.abandoned || row.rounds.length >= row.attempt.rounds.length || now >= row.attempt.endsAt)
    return cupConflict('Rehearsal Cup attempt is closed.')
  if (reuseRehearsalSession(row, now, replaceId)) return row
  if (row.issuedCount >= MAX_OFFICIAL_CUP_SESSIONS) throw new HttpError(HTTP_STATUS.tooManyRequests, 'Cup session quota reached.')
  const restartsUsed = row.restartsUsed + (row.roundIssued || row.session ? 1 : 0)
  if (restartsUsed > MAX_VERIFIED_CUP_RESTARTS) return cupConflict('No Cup restarts remaining.')
  requireRehearsalSessionIdentity(row, session, now)
  const { replacedSessionId: _previous, ...rest } = row
  return { ...rest, session, issuedCount: row.issuedCount + 1, restartsUsed, roundIssued: true as const,
    ...(row.session ? { replacedSessionId: row.session.sessionId } : {}) }
}

export function recordRehearsalCupRound(row: RehearsalCupAttempt, round: RehearsalCupRound, now: number) {
  const previous = row.rounds.find(item => item.sessionId === round.sessionId)
  if (previous) {
    if (previous.fingerprint !== round.fingerprint) return cupConflict('Cup proof changed.')
    return row
  }
  if (row.abandoned || row.session?.sessionId !== round.sessionId || now >= row.attempt.endsAt ||
      row.rounds.length >= row.attempt.rounds.length) return cupConflict('Cup round session changed.')
  const { session: _session, roundIssued: _issued, replacedSessionId: _replaced, ...rest } = row
  return { ...rest, rounds: [...row.rounds, round] }
}
