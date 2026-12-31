import type { ApiConfig } from '../infrastructure/config.js'
import { cupScore, SOLO_WEEKLY_BOARD, SOLO_CUP_DIFFICULTY } from '../../../../src/domain/race/cupLeaderboard.js'
import { MIXED_CUP_SCORING, MIXED_DRIFT_INDEX, mixedCupScore, type MixedCupCalibration } from '../../../../src/domain/race/mixedCup.js'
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
import type { CupRoundReceipt } from './cupProofVerification.js'

const MICROS_PER_MS = 1000

export function verifiedCupRoundTimeMs(timeMicros: number): number {
  return Math.max(1, Math.round(timeMicros / MICROS_PER_MS))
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
  readonly scoring?: typeof MIXED_CUP_SCORING
}

export function sameCupRoundReceipt(left: CupRoundReceipt, right: CupRoundReceipt): boolean {
  return left.timeMicros === right.timeMicros && left.proofHash === right.proofHash &&
    left.ghostId === right.ghostId && left.ghostDigest === right.ghostDigest &&
    left.verificationMs === right.verificationMs && left.driftPoints === right.driftPoints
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
      !sameCalibration(attempt.calibration, snapshot.calibration) ||
      attempt.rounds.some((round, index) => round.courseId !== snapshot.trackIds[index]))
    throw new Error('Verified Cup scoring revision differs from its manifest.')
}

function sameCalibration(left: MixedCupCalibration | undefined, right: MixedCupCalibration | undefined): boolean {
  if (!left || !right) return left === right
  return left.raceMicros === right.raceMicros && left.driftPoints === right.driftPoints && left.driftSeconds === right.driftSeconds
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
  const score = attempt.calibration ? scoreMixedAttempt(row, attempt.calibration) : cupScore({
    board: SOLO_WEEKLY_BOARD, week: attempt.week, difficulty: SOLO_CUP_DIFFICULTY, car: attempt.car,
    rounds: row.receipts.map(({ receipt }) => ({ points: 10, timeMs: verifiedCupRoundTimeMs(receipt.timeMicros) })),
  })
  return { ...score, attemptId: attempt.id, revision: attempt.revision, physicsVersion: attempt.physicsVersion,
    projectionId: finalCupProjectionId(row), rounds: row.receipts, car: attempt.car,
    ...(attempt.playerTuning ? { playerTuning: attempt.playerTuning } : {}) }
}

function scoreMixedAttempt(row: OrderedCupAttempt, calibration: MixedCupCalibration) {
  const race = row.receipts[0]?.receipt
  const drift = row.receipts[MIXED_DRIFT_INDEX]?.receipt
  if (!race || race.driftPoints !== undefined || drift?.driftPoints === undefined)
    throw new Error('Verified mixed Cup receipts are missing or out of order.')
  return { ...mixedCupScore(calibration, race.timeMicros, drift.driftPoints), scoring: MIXED_CUP_SCORING }
}

export function finalCupProofRef(row: OrderedCupAttempt): CupProofJobRef | undefined {
  const last = row.receipts.at(-1)
  return row.receipts.length === row.attempt.rounds.length && last ? { userId: row.userId, jobId: last.jobId } : undefined
}
