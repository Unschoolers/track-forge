import { orderedCupAttemptId } from './cupBoardIdentity.js'
import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/httpError.js'
import { digest, isDigest } from '../tracks/trackBackup.js'
import { MAX_VERIFIED_CUP_RESTARTS } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { isCarId } from '../../../../src/domain/carId.js'
import { MAX_CUP_ROUNDS } from '../../../../src/domain/race/cupLineup.js'
import { decodeMixedCupCalibration, cupDriftSeconds, cupScoring, validCupCalibration } from '../../../../src/domain/race/mixedCup.js'
import { decodeCupRoundSettings, MAX_CUP_ROUND_LAPS } from '../../../../src/domain/race/cupRoundSettings.js'
import { isRemoteCupCourseId } from '../../../../src/domain/race/remoteCupCourse.js'
import { decodeCupPlayerTuning, sameCupPlayerTuning, validSetup } from '../verification/replayContract.js'
import type { RaceProofSession } from '../verification/replayVerification.js'
import { cupProofJobId, type CupProofAdmissionJob } from './cupProofAdmissionStore.js'
import { cupRoundAuthorization, type CupAttempt } from './cupAttempt.js'
import { validCupRoundReceipt, type CupRoundReceipt } from './cupProofVerification.js'
import { MAX_OFFICIAL_CUP_SESSIONS } from './cupAttemptLimits.js'

const KIND = 'official-cup-attempt' as const
const uuidPattern = /^[a-f0-9-]{36}$/

export interface OrderedCupReceipt {
  readonly jobId: string
  readonly receipt: CupRoundReceipt
}
export interface OrderedCupAttempt {
  readonly id: string
  readonly kind: typeof KIND
  readonly schemaVersion: 1
  readonly ttl: -1
  readonly userId: string
  readonly attempt: CupAttempt
  readonly issuedCount: number
  readonly restartsUsed?: number
  readonly roundIssued?: true
  readonly replacedSessionId?: string
  readonly completedAttemptIds?: readonly string[]
  readonly abandonedAttemptIds?: readonly string[]
  readonly abandoning?: true
  readonly receipts: readonly OrderedCupReceipt[]
  readonly session?: RaceProofSession
  readonly pendingJobId?: string
  readonly retired?: true
  readonly retirementComplete?: true
  readonly erasing?: true
  readonly erasureComplete?: true
}
export interface OrderedAttemptRef { readonly userId: string; readonly week: number }

export { orderedCupAttemptId } from './cupBoardIdentity.js'
export function newOrderedCupAttempt(attempt: CupAttempt): OrderedCupAttempt {
  const row: OrderedCupAttempt = { id: orderedCupAttemptId(attempt.week), kind: KIND, schemaVersion: 1,
    ttl: -1, userId: attempt.userId, attempt, issuedCount: 0, receipts: [] }
  assertOrderedCupAttempt(row, { userId: attempt.userId, week: attempt.week })
  return row
}

function validAttemptIdentity(attempt: CupAttempt, ref: OrderedAttemptRef): boolean {
  return !!attempt && attempt.userId === ref.userId && isPlayerId(ref.userId) &&
    attempt.week === ref.week && uuidPattern.test(attempt.id) && isDigest(attempt.revision) &&
    isDigest(attempt.physicsVersion) && isCarId(attempt.car) && validAttemptWindow(attempt) && validAttemptTuning(attempt)
}

function validAttemptWindow(attempt: CupAttempt): boolean {
  return Number.isSafeInteger(attempt.issuedAt) && Number.isSafeInteger(attempt.endsAt) &&
    attempt.issuedAt >= 0 && attempt.issuedAt < attempt.endsAt
}

function validAttemptTuning(attempt: CupAttempt): boolean {
  return attempt.playerTuning === undefined || decodeCupPlayerTuning(attempt.playerTuning) !== undefined
}
function validRounds(attempt: CupAttempt): boolean {
  const rounds = attempt.rounds
  return Array.isArray(rounds) && rounds.length > 0 && rounds.length <= MAX_CUP_ROUNDS &&
    validDiscipline(attempt) && rounds.every((round, index) => !!round && isRemoteCupCourseId(round.courseId) && isDigest(round.contentDigest) &&
      !!decodeCupRoundSettings([round.settings], 1) && round.settings.laps <= MAX_CUP_ROUND_LAPS &&
      round.driftSeconds === cupDriftSeconds(attempt.calibration, index))
}
function validDiscipline(attempt: CupAttempt): boolean {
  if (attempt.timing !== undefined) return attempt.timing === 'microseconds' && attempt.calibration === undefined
  if (attempt.calibration === undefined) return true
  const calibration = decodeMixedCupCalibration(attempt.calibration)
  return !!calibration && attempt.playerTuning === undefined &&
    validCupCalibration(cupScoring(calibration), calibration, attempt.rounds.map(round => round?.settings))
}
function validReceipts(row: OrderedCupAttempt): boolean {
  const receipts = row.receipts
  return Array.isArray(receipts) && receipts.length <= row.attempt.rounds.length &&
    receipts.length <= row.issuedCount && receipts.every((entry, index) => !!entry && isDigest(entry.jobId) &&
      validCupRoundReceipt(entry.receipt) && (entry.receipt.driftPoints !== undefined) ===
        (row.attempt.rounds[index]?.driftSeconds !== undefined)) && new Set(receipts.map(entry => entry.jobId)).size === receipts.length
}
function validSessionClock(session: RaceProofSession, attempt: CupAttempt): boolean {
  return Number.isSafeInteger(session.issuedAt) && session.issuedAt >= attempt.issuedAt &&
    session.issuedAt < attempt.endsAt && session.expiresAt === session.issuedAt + 900_000
}
function validSession(row: OrderedCupAttempt): boolean {
  const s = row.session
  if (!s) return row.pendingJobId === undefined
  const cup = s.setup?.cup
  const round = row.attempt.rounds[row.receipts.length]
  if (!cup || !round || !validSetup(s.setup) || !uuidPattern.test(s.sessionId) ||
      s.userId !== row.userId || s.physicsVersion !== row.attempt.physicsVersion ||
      !validSessionClock(s, row.attempt)) return false
  return validRoundSession(row, s, cup, round)
}
function validRoundSession(row: OrderedCupAttempt, s: RaceProofSession,
  cup: NonNullable<RaceProofSession['setup']['cup']>, round: CupAttempt['rounds'][number]): boolean {
  return cup.attemptId === row.attempt.id && cup.revision === row.attempt.revision &&
    cup.roundIndex === row.receipts.length && s.setup.car === row.attempt.car &&
    sameCupPlayerTuning(s.setup.playerTuning, row.attempt.playerTuning) && validRoundSetup(s, cup, round) &&
    (row.pendingJobId === undefined || row.pendingJobId === cupProofJobId(row.userId, s.sessionId))
}
function validRoundSetup(s: RaceProofSession, cup: NonNullable<RaceProofSession['setup']['cup']>, round: CupAttempt['rounds'][number]): boolean {
  return cup.lighting === round.settings.lighting && cup.weather === round.settings.weather &&
    cup.driftSeconds === round.driftSeconds && s.setup.laps === round.settings.laps && s.revision === round.contentDigest &&
    s.trackId === digest(JSON.stringify(['weekly-cup-course', round.courseId]))
}
function validCompletedAttempts(row: OrderedCupAttempt): boolean {
  const completed = row.completedAttemptIds ?? []
  const abandoned = row.abandonedAttemptIds ?? []
  if (!Array.isArray(completed) || !Array.isArray(abandoned)) return false
  const ids = [...completed, ...abandoned]
  return ids.length <= row.issuedCount && ids.every(id => typeof id === 'string' && uuidPattern.test(id) && id !== row.attempt.id) &&
    new Set(ids).size === ids.length
}

export function completedAttemptIncludes(row: OrderedCupAttempt, attemptId: string | undefined): boolean {
  return attemptId !== undefined && (row.completedAttemptIds?.includes(attemptId) ?? false)
}

export function finishedAttemptIncludes(row: OrderedCupAttempt, attemptId: string | undefined): boolean {
  return completedAttemptIncludes(row, attemptId) || attemptId !== undefined && (row.abandonedAttemptIds?.includes(attemptId) ?? false)
}

function validAbandonment(row: OrderedCupAttempt): boolean {
  return row.abandoning === undefined || row.abandoning === true && row.receipts.length < row.attempt.rounds.length
}

function validRetirement(row: OrderedCupAttempt): boolean {
  return (row.retired === undefined || row.retired === true) &&
    (row.retirementComplete === undefined || row.retirementComplete === true && row.retired === true) &&
    (row.erasing === undefined || row.erasing === true && row.retired === true) &&
    (row.erasureComplete === undefined || row.erasureComplete === true && row.erasing === true && row.retirementComplete === true)
}

function validRestartState(row: OrderedCupAttempt): boolean {
  const used = row.restartsUsed ?? 0
  return Number.isSafeInteger(used) && used >= 0 && used <= MAX_VERIFIED_CUP_RESTARTS &&
    used <= row.issuedCount && (row.roundIssued === undefined || row.roundIssued === true) && validReplacement(row)
}

function validReplacement(row: OrderedCupAttempt): boolean {
  const id = row.replacedSessionId
  return id === undefined || Boolean(row.session && uuidPattern.test(id) && id !== row.session.sessionId && (row.restartsUsed ?? 0) > 0)
}

export function assertOrderedCupAttempt(row: OrderedCupAttempt, ref: OrderedAttemptRef): void {
  if (row.id !== orderedCupAttemptId(ref.week) || row.kind !== KIND || row.schemaVersion !== 1 ||
      row.ttl !== -1 || row.userId !== ref.userId || !validAttemptIdentity(row.attempt, ref) ||
      !validRounds(row.attempt) || !Number.isSafeInteger(row.issuedCount) ||
      row.issuedCount < 0 || row.issuedCount > MAX_OFFICIAL_CUP_SESSIONS ||
      !validRestartState(row) || !validCompletedAttempts(row) || !validAbandonment(row) || !validRetirement(row) || !validReceipts(row) || !validSession(row)) throw new Error('Invalid stored official Cup attempt.')
}

function conflict(message: string): never { throw new HttpError(HTTP_STATUS.conflict, message) }

export function cupStartsUsed(row: OrderedCupAttempt): number {
  return 1 + (row.completedAttemptIds?.length ?? 0) + (row.abandonedAttemptIds?.length ?? 0)
}

function consumeCupRestart(row: OrderedCupAttempt): number {
  const used = row.restartsUsed ?? 0
  if (used >= MAX_VERIFIED_CUP_RESTARTS) conflict('No Cup restarts remaining.')
  return used + 1
}

function existingCupSession(row: OrderedCupAttempt, now: number, replaceSessionId?: string): boolean {
  if (replaceSessionId === undefined) return Boolean(row.session && row.session.expiresAt > now)
  if (row.replacedSessionId === replaceSessionId && row.session && row.session.expiresAt > now) return true
  if (row.session?.sessionId !== replaceSessionId) conflict('Cup round session changed. Reopen the Cup.')
  return false
}

/** Only the next ordered round may issue a session. Expired unsubmitted
 * sessions can be replaced but every fresh issue consumes the same quota. */
export function issueOrderedCupSession(row: OrderedCupAttempt, session: RaceProofSession, now: number, replaceSessionId?: string): OrderedCupAttempt {
  if (row.retired) conflict('This Cup attempt was withdrawn.')
  if (row.abandoning) conflict('This Cup attempt is being abandoned.')
  if (row.pendingJobId) conflict('Recover the pending Cup round first.')
  if (row.receipts.length === row.attempt.rounds.length) conflict('Cup attempt is complete.')
  if (now < row.attempt.issuedAt || now >= row.attempt.endsAt) conflict('Cup attempt is no longer active.')
  if (existingCupSession(row, now, replaceSessionId)) return row
  if (row.issuedCount >= MAX_OFFICIAL_CUP_SESSIONS)
    throw new HttpError(HTTP_STATUS.tooManyRequests, 'Weekly Cup session quota reached.')
  cupRoundAuthorization(row.attempt, { userId: row.userId, roundIndex: row.receipts.length,
    activeWeek: row.attempt.week, activeRevision: row.attempt.revision, physicsVersion: session.physicsVersion, now })
  if (session.issuedAt !== now) conflict('Cup session clock changed.')
  const restartsUsed = row.roundIssued || row.session ? consumeCupRestart(row) : row.restartsUsed ?? 0
  const { replacedSessionId: _previous, ...rest } = row
  const next = { ...rest, session, issuedCount: row.issuedCount + 1, restartsUsed, roundIssued: true as const,
    ...(row.session ? { replacedSessionId: row.session.sessionId } : {}) }
  assertOrderedCupAttempt(next, { userId: row.userId, week: row.attempt.week })
  return next
}

export function bindOrderedCupProof(row: OrderedCupAttempt, job: CupProofAdmissionJob): OrderedCupAttempt {
  if (row.retired) conflict('This Cup attempt was withdrawn.')
  if (row.abandoning) conflict('This Cup attempt is being abandoned.')
  if (row.session?.sessionId !== job.session.sessionId || row.userId !== job.userId ||
      row.attempt.week !== job.week || job.session.setup.cup?.attemptId !== row.attempt.id)
    conflict('Cup round session changed.')
  if (row.pendingJobId === job.id) return row
  if (row.pendingJobId) conflict('Recover the pending Cup round first.')
  const next = { ...row, pendingJobId: job.id }
  assertOrderedCupAttempt(next, { userId: row.userId, week: row.attempt.week })
  return next
}

export function applyOrderedCupOutcome(row: OrderedCupAttempt, job: CupProofAdmissionJob): OrderedCupAttempt {
  if (row.pendingJobId !== job.id || row.session?.sessionId !== job.session.sessionId)
    conflict('Cup round proof changed.')
  const { session: _session, pendingJobId: _pending, replacedSessionId: _replacement, ...rest } = row
  if (job.resolution?.kind === 'rejected' || job.resolution?.kind === 'cancelled') return { ...rest, roundIssued: true }
  if (job.verification?.kind !== 'verified') conflict('Cup round verification is pending.')
  const { roundIssued: _issued, ...verified } = rest
  const next = { ...verified, receipts: [...row.receipts, { jobId: job.id, receipt: job.verification.receipt }] }
  assertOrderedCupAttempt(next, { userId: row.userId, week: row.attempt.week })
  return next
}
