import type { ApiConfig } from '../infrastructure/config.js'
import { cupScore, CUP_POINTS, SOLO_WEEKLY_BOARD, SOLO_CUP_DIFFICULTY } from '../../../../src/domain/race/cupLeaderboard.js'
import type { CupTiming } from '../../../../src/domain/race/cupTiming.js'
import { cupScoring, decodeMixedCupCalibration, scoredCupResult, type MixedCupCalibration, type ScoredCup } from '../../../../src/domain/race/mixedCup.js'
import { isVerifiedCup, type CupSnapshot } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { sameCupPlayerTuning, type CupReplayContext, type PlayerTuning } from '../../../../src/domain/race/replayContract.js'
import { readCupManifest } from './weeklyCupManifestStore.js'
import { cupRoundAuthorization, validCupAttemptTuning } from './cupAttempt.js'
import { readOrderedCupAttempt, readArchivedCupAttempt } from './cupOrderedAttemptStore.js'
import { completedAttemptIncludes, type OrderedCupAttempt, type OrderedCupReceipt } from './cupOrderedAttempt.js'
import { readCupProofAdmission, type CupProofAdmissionJob, type CupProofJobRef } from './cupProofAdmissionStore.js'
import { mayPruneVerifiedGhosts } from './cupVerifiedGhostRetention.js'
import { readVerifiedCupRoundGhost } from './cupVerifiedRoundStore.js'
import { cupRoundProjectionId, finalCupProjectionId } from './cupRoundProjectionIdentity.js'
import { type CupRoundReceipt, mixedRoundResult } from './cupProofVerification.js'

const MICROS_PER_MS = 1000

export function verifiedCupRoundTimeMs(timeMicros: number): number {
  return Math.max(1, Math.round(timeMicros / MICROS_PER_MS))
}

export function verifiedRaceCupTimeMs(rounds: readonly OrderedCupReceipt[], timing: CupTiming | undefined): number {
  if (timing === 'microseconds')
    return rounds.reduce((sum, { receipt }) => sum + receipt.timeMicros, 0) / MICROS_PER_MS
  return rounds.reduce((sum, { receipt }) => sum + verifiedCupRoundTimeMs(receipt.timeMicros), 0)
}

export interface VerifiedCupScore {
  readonly attemptId: string
  readonly revision: string
  readonly physicsVersion: string
  readonly projectionId: string
  readonly rounds: readonly OrderedCupReceipt[]
  readonly car: OrderedCupAttempt['attempt']['car']
  readonly playerTuning?: PlayerTuning
  readonly points: number
  readonly timeMs: number
  readonly rankKey: number
  readonly scoring?: ScoredCup
  readonly timing?: CupTiming
}

function sameDriftQuest(left: CupRoundReceipt['driftQuest'], right: CupRoundReceipt['driftQuest']): boolean {
  if (!left || !right) return left === right
  return left.clean === right.clean && left.skill === right.skill && left.hunterPoints === right.hunterPoints
}

export function sameCupRoundReceipt(left: CupRoundReceipt, right: CupRoundReceipt): boolean {
  return left.timeMicros === right.timeMicros && left.proofHash === right.proofHash &&
    left.ghostId === right.ghostId && left.ghostDigest === right.ghostDigest &&
    left.verificationMs === right.verificationMs && left.driftPoints === right.driftPoints &&
    sameDriftQuest(left.driftQuest, right.driftQuest)
}

export function assertRoundIdentity(row: OrderedCupAttempt, job: CupProofAdmissionJob, index: number): void {
  const attempt = row.attempt
  const session = job.session
  const context = session.setup.cup
  const auth = cupRoundAuthorization(attempt, { userId: job.userId, roundIndex: index,
    activeWeek: job.week, activeRevision: context?.revision ?? '', physicsVersion: session.physicsVersion, now: job.receivedAt })
  if (!context || context.attemptId !== attempt.id || context.roundIndex !== index || !matchesRoundSetup(session, context, auth))
    throw new Error('Verified Cup receipt belongs to a different round.')
}

function matchesRoundSetup(session: CupProofAdmissionJob['session'], context: CupReplayContext,
  auth: ReturnType<typeof cupRoundAuthorization>): boolean {
  return session.trackId === auth.trackId && session.revision === auth.revision &&
    session.setup.car === auth.race.car && session.setup.laps === auth.race.laps &&
    context.lighting === auth.race.cup?.lighting && context.weather === auth.race.cup?.weather &&
    context.driftSeconds === auth.race.cup?.driftSeconds &&
    sameCupPlayerTuning(session.setup.playerTuning, auth.race.playerTuning)
}

async function validateRound(config: ApiConfig, row: OrderedCupAttempt, entry: OrderedCupReceipt, index: number, requireGhost: boolean): Promise<void> {
  const job = await readCupProofAdmission(config, { userId: row.userId, jobId: entry.jobId })
  if (job?.verification?.kind !== 'verified' || !sameCupRoundReceipt(job.verification.receipt, entry.receipt))
    throw new Error('Ordered Cup receipt is missing or changed.')
  assertRoundIdentity(row, job, index)
  if (index < row.receipts.length - 1 &&
      (job.resolution?.kind !== 'projected' || job.resolution.projectionId !== cupRoundProjectionId(row, job.id)))
    throw new Error('Intermediate Cup receipt was not durably projected.')
  if (requireGhost) await readVerifiedCupRoundGhost(config, job, entry.receipt)
}

export { finalCupProjectionId } from './cupRoundProjectionIdentity.js'

async function scoreAttempt(config: ApiConfig, final: CupProofAdmissionJob): Promise<OrderedCupAttempt | undefined> {
  const current = (await readOrderedCupAttempt(config, { userId: final.userId, week: final.week }))?.row
  if (!current || current.retired) return
  const attemptId = final.session.setup.cup?.attemptId
  if (current.attempt.id === attemptId) return current
  // Archived results are read-only, and only a terminal retry may resolve them.
  if (attemptId && final.resolution?.kind === 'projected' && completedAttemptIncludes(current, attemptId))
    return readArchivedCupAttempt(config, { userId: final.userId, week: final.week }, attemptId)
}

export function assertCupScoringManifest(row: OrderedCupAttempt, snapshot: CupSnapshot, revision: string): void {
  const attempt = row.attempt
  if (!isVerifiedCup(snapshot) || revision !== attempt.revision || snapshot.car !== attempt.car ||
      !validCupAttemptTuning(snapshot, attempt.playerTuning) || snapshot.trackIds.length !== attempt.rounds.length ||
      attempt.timing !== snapshot.timing || !sameCalibration(attempt.calibration, snapshot.calibration) ||
      attempt.rounds.some((round, index) => round.courseId !== snapshot.trackIds[index]))
    throw new Error('Verified Cup scoring revision differs from its manifest.')
}

function sameCalibration(left: MixedCupCalibration | undefined, right: MixedCupCalibration | undefined): boolean {
  if (!left || !right) return left === right
  const decoded = decodeMixedCupCalibration(left)
  return !!decoded && JSON.stringify(decoded) === JSON.stringify(decodeMixedCupCalibration(right))
}

function completedAttempt(row: OrderedCupAttempt | undefined): row is OrderedCupAttempt {
  return !!row && !row.retired && !row.pendingJobId && !row.session && row.receipts.length === row.attempt.rounds.length
}

/** The admitted final job is the only authority for this completed attempt.
 * Read every durable round in order; client times, ghosts and points are never inputs. */
export async function deriveVerifiedCupScore(config: ApiConfig, final: CupProofAdmissionJob): Promise<VerifiedCupScore> {
  const row = await scoreAttempt(config, final)
  if (!completedAttempt(row) || row.receipts.at(-1)?.jobId !== final.id) throw new Error('Verified Cup attempt is not complete.')
  const manifest = await readCupManifest(config, final.week, 'current')
  if (!manifest) throw new Error('Verified Cup scoring revision differs from its manifest.')
  assertCupScoringManifest(row, manifest.snapshot, manifest.revision)
  const alreadyProjected = final.resolution?.kind === 'projected' && final.resolution.projectionId === finalCupProjectionId(row)
  const requireGhost = !alreadyProjected || !await mayPruneVerifiedGhosts(config, manifest, Date.now())
  for (const [index, entry] of row.receipts.entries()) await validateRound(config, row, entry, index, requireGhost)
  return scoreVerifiedAttempt(row)
}

/** Canonical score math shared after the respective storage adapters validate every receipt. */
export function scoreVerifiedAttempt(row: OrderedCupAttempt): VerifiedCupScore {
  const attempt = row.attempt
  if (!completedAttempt(row))
    throw new Error('Verified Cup attempt is not complete.')
  const score = attempt.calibration ? scoreMixedAttempt(row, attempt.calibration) : scoreRaceAttempt(row)
  return { ...score, attemptId: attempt.id, revision: attempt.revision, physicsVersion: attempt.physicsVersion,
    projectionId: finalCupProjectionId(row), rounds: row.receipts, car: attempt.car,
    ...(attempt.playerTuning ? { playerTuning: attempt.playerTuning } : {}) }
}

function scoreRaceAttempt({ attempt, receipts }: OrderedCupAttempt) {
  if (attempt.timing === 'microseconds') {
    const timeMs = verifiedRaceCupTimeMs(receipts, attempt.timing)
    return { points: CUP_POINTS[0] * receipts.length, timeMs, rankKey: timeMs, timing: attempt.timing }
  }
  return cupScore({
    board: SOLO_WEEKLY_BOARD, week: attempt.week, difficulty: SOLO_CUP_DIFFICULTY, car: attempt.car,
    rounds: receipts.map(({ receipt }) => ({ points: CUP_POINTS[0], timeMs: verifiedCupRoundTimeMs(receipt.timeMicros) })),
  })
}

function scoreMixedAttempt(row: OrderedCupAttempt, calibration: MixedCupCalibration) {
  const results = row.receipts.map(({ receipt }) => mixedRoundResult(receipt))
  return { ...scoredCupResult(calibration, results), scoring: cupScoring(calibration) }
}

export function finalCupProofRef(row: OrderedCupAttempt): CupProofJobRef | undefined {
  const last = row.receipts.at(-1)
  return row.receipts.length === row.attempt.rounds.length && last ? { userId: row.userId, jobId: last.jobId } : undefined
}
