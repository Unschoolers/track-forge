import type { ApiConfig } from '../infrastructure/config.js'
import { readCurrentPartitionItem } from '../infrastructure/partitionSessionFence.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { isDigest } from '../tracks/trackBackup.js'
import { validCupRoundReceipt } from './cupProofVerification.js'
import { registeredPlayerName } from '../auth/playerNames.js'
import { creatorSafetyKey } from '../moderation/publicContentSafety.js'
import { verifiedCupScoreAddress } from './cupVerifiedScoreRetirement.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { isVerifiedCup } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { cupScoreCeiling, isScoredCup, MIXED_ROUND_UNITS } from '../../../../src/domain/race/mixedCup.js'
import { decodeCupPlayerTuning, sameCupPlayerTuning } from '../../../../src/domain/race/replayContract.js'
import { readCupManifest } from './weeklyCupManifestStore.js'
import type { OrderedCupAttempt } from './cupOrderedAttempt.js'
import { SOLO_CUP_DIFFICULTY, validCupName } from '../../../../src/domain/race/cupLeaderboard.js'
import { awardWeeklyCupCompletion, registerPodiumCandidate } from './cupPodium.js'
import { changeCupProofVerification, type CupProofJobRef } from './cupProofAdmissionStore.js'
import { requireAdmittedCupProof, releaseResolvedCupProof } from './cupProofGate.js'
import { deriveVerifiedCupScore, finalCupProofRef, sameCupRoundReceipt, type VerifiedCupScore } from './cupVerifiedScore.js'
import { validStoredCupTime } from './cupScoreTime.js'

export interface VerifiedCupRecord extends VerifiedCupScore {
  readonly id: string
  readonly leaderboardId: string
  readonly userId: string
  readonly kind: 'casual-cup-best'
  readonly name: string
  readonly creatorKey: string
  readonly moderated?: true
  readonly _etag?: string
}

/** Same deterministic board/record identity used by the historical readers.
 * Ghosts remain separate bounded owner documents; only references are stored. */
export async function candidateRecord(config: ApiConfig, ref: CupProofJobRef, week: number,
  score: VerifiedCupScore): Promise<VerifiedCupRecord> {
  const address = verifiedCupScoreAddress(ref.userId, week)
  const name = await registeredPlayerName(config, ref.userId)
  return { ...score, ...address, userId: ref.userId, kind: 'casual-cup-best', creatorKey: creatorSafetyKey(ref.userId),
    ...(validCupName(name) ? { name } : { name: 'Hidden racer', moderated: true }) }
}

function sameRounds(stored: VerifiedCupScore['rounds'], expected: VerifiedCupScore['rounds']): boolean {
  return Array.isArray(stored) && stored.length === expected.length && expected.every((entry, index) => {
    const saved = stored[index]
    return !!saved && saved.jobId === entry.jobId && !!saved.receipt && sameCupRoundReceipt(saved.receipt, entry.receipt)
  })
}

function sameScoreBoard(stored: VerifiedCupRecord, expected: VerifiedCupRecord): boolean {
  return stored.kind === expected.kind && stored.id === expected.id && stored.leaderboardId === expected.leaderboardId &&
    stored.userId === expected.userId && stored.revision === expected.revision &&
    stored.physicsVersion === expected.physicsVersion && stored.car === expected.car &&
    stored.scoring === expected.scoring && stored.timing === expected.timing
}

function sameScoreSource(stored: VerifiedCupRecord, expected: VerifiedCupRecord): boolean {
  return sameScoreBoard(stored, expected) && stored.projectionId === expected.projectionId && stored.attemptId === expected.attemptId
}

function sameScore(stored: VerifiedCupRecord, expected: VerifiedCupRecord): boolean {
  return sameScoreSource(stored, expected) && stored.points === expected.points && stored.timeMs === expected.timeMs && stored.rankKey === expected.rankKey &&
    compatibleScoreTuning(stored, expected) && sameCupPlayerTuning(stored.playerTuning, expected.playerTuning) && sameRounds(stored.rounds, expected.rounds)
}

async function readScore(config: ApiConfig, candidate: VerifiedCupRecord): Promise<VerifiedCupRecord | undefined> {
  try {
    const { resource, statusCode } = await readCurrentPartitionItem<VerifiedCupRecord>(cosmosContainer(config, 'records'), 'leaderboardId', candidate.leaderboardId, candidate.id)
    if (statusCode === 404 && resource === undefined) return
    if (!resource) throw new Error('Missing official Cup score resource.')
    return resource
  } catch (error) {
    if (isNotFoundError(error)) return
    throw error
  }
}

function compatibleScoreTuning(existing: VerifiedCupRecord, candidate: VerifiedCupRecord): boolean {
  return candidate.playerTuning ? decodeCupPlayerTuning(existing.playerTuning)?.revision === candidate.playerTuning.revision
    : existing.playerTuning === undefined
}

function comparableBest(existing: VerifiedCupRecord, candidate: VerifiedCupRecord): boolean {
  return sameScoreBoard(existing, candidate) && comparablePoints(existing, candidate) && compatibleScoreTuning(existing, candidate) && isDigest(existing.projectionId) &&
    validStoredCupTime(existing.timeMs, candidate.timing) &&
    Array.isArray(existing.rounds) && existing.rounds.length === candidate.rounds.length &&
    existing.rounds.every(entry => isDigest(entry?.jobId) && validCupRoundReceipt(entry.receipt))
}

function comparablePoints(existing: VerifiedCupRecord, candidate: VerifiedCupRecord): boolean {
  if (!isScoredCup(candidate.scoring)) return existing.points === candidate.points
  const ceiling = cupScoreCeiling(candidate.scoring)
  return Number.isSafeInteger(existing.points) && existing.points >= 0 && existing.points <= candidate.rounds.length * MIXED_ROUND_UNITS &&
    existing.timeMs === ceiling + 1 - existing.points && existing.rankKey === existing.timeMs
}

export function bestAlreadyPublished(existing: VerifiedCupRecord, candidate: VerifiedCupRecord): boolean {
  if (existing.projectionId === candidate.projectionId) {
    if (!sameScore(existing, candidate)) throw new Error('Official Cup score conflicts with existing publication.')
    return true
  }
  if (!comparableBest(existing, candidate) || existing.attemptId === candidate.attemptId)
    throw new Error('Official Cup score conflicts with existing publication.')
  // The indexed sort key is elapsed time for Race Cups and the
  // inverse calibrated score for mixed Cups. Exact ties keep the first publication.
  return existing.timeMs <= candidate.timeMs
}

export function improvedCupBest(candidate: VerifiedCupRecord, existing: VerifiedCupRecord): VerifiedCupRecord {
  const { moderated: _candidateModeration, ...score } = candidate
  return { ...score, name: existing.name, creatorKey: existing.creatorKey, ...(existing.moderated ? { moderated: true } : {}) }
}

async function writeBest(config: ApiConfig, candidate: VerifiedCupRecord, existing: VerifiedCupRecord | undefined): Promise<boolean> {
  const container = cosmosContainer(config, 'records')
  try {
    if (!existing) await withCosmosRetry(() => container.items.create(candidate))
    else {
      if (!existing._etag) throw new Error('Missing official Cup best ETag.')
      const condition = existing._etag
      // Keep the stored public identity and moderation state on improvement.
      const next = improvedCupBest(candidate, existing)
      await withCosmosRetry(() => container.item(candidate.id, candidate.leaderboardId).replace(next,
        { accessCondition: { type: 'IfMatch', condition } }))
    }
    return true
  } catch (error) {
    const saved = await readScore(config, candidate)
    if (saved && bestAlreadyPublished(saved, candidate)) return true
    if (isConflictError(error) || isPreconditionFailedError(error)) return false
    throw error
  }
}

/** Monotonic best under the exact same immutable scoring contract. A slower
 * or equal completion still resolves its proof; a retirement is never replaced. */
async function persistScore(config: ApiConfig, candidate: VerifiedCupRecord): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const existing = await readScore(config, candidate)
    if (existing && bestAlreadyPublished(existing, candidate)) return
    if (await writeBest(config, candidate, existing)) return
  }
  throw new Error('Official Cup best changed repeatedly during publication.')
}

async function acknowledgeScore(config: ApiConfig, ref: CupProofJobRef, score: VerifiedCupScore): Promise<void> {
  const saved = await changeCupProofVerification(config, ref, job => {
    if (job.verification?.kind !== 'verified') throw new Error('Final Cup verification receipt is missing.')
    return { verification: job.verification, resolution: { kind: 'projected',
      proofHash: job.verification.receipt.proofHash, projectionId: score.projectionId } }
  })
  if (saved.resolution?.kind !== 'projected' || saved.resolution.projectionId !== score.projectionId)
    throw new Error('Final Cup projection acknowledgement conflicts.')
  await releaseResolvedCupProof(config, ref)
}

/** Internal only until account purge/withdrawal and public admission are
 * integrated. Accepted work can project after cutoff under its existing fence.
 * Cross-partition operations are recoverable, not assumed atomic. */
export async function projectVerifiedCupScore(config: ApiConfig, ref: CupProofJobRef): Promise<VerifiedCupScore> {
  const final = await requireAdmittedCupProof(config, ref)
  const score = await deriveVerifiedCupScore(config, final)
  if (final.resolution) {
    if (final.resolution.kind !== 'projected' || final.resolution.projectionId !== score.projectionId)
      throw new Error('Final Cup projection identity conflicts.')
    await releaseResolvedCupProof(config, ref)
    return score
  }
  await requireAccountNotDeleting(config, ref.userId)
  const candidate = await candidateRecord(config, ref, final.week, score)
  // Discovery first; after any failure the final proof remains discoverable.
  await registerPodiumCandidate(config, ref.userId, final.week, SOLO_CUP_DIFFICULTY, ref)
  await persistScore(config, candidate)
  await requireAccountNotDeleting(config, ref.userId)
  const current = await requireAdmittedCupProof(config, ref)
  if (current.resolution?.kind === 'cancelled') throw new Error('Cup attempt was withdrawn.')
  await awardWeeklyCupCompletion(config, ref.userId, final.week, ref, final.receivedAt)
  await acknowledgeScore(config, ref, score)
  return score
}


/** Legacy internal test/practice attempts are not competitive projections. */
export async function hasVerifiedScoring(config: ApiConfig, row: OrderedCupAttempt): Promise<boolean> {
  const manifest = await readCupManifest(config, row.attempt.week, 'current')
  if (!manifest || manifest.revision !== row.attempt.revision)
    throw new Error('Ordered Cup attempt revision differs from its manifest.')
  return isVerifiedCup(manifest.snapshot)
}

export async function projectCompletedVerifiedAttempt(config: ApiConfig, row: OrderedCupAttempt): Promise<void> {
  const final = finalCupProofRef(row)
  if (!row.retired && final && await hasVerifiedScoring(config, row)) await projectVerifiedCupScore(config, final)
}
