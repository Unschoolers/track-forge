import type { ApiConfig } from '../infrastructure/config.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { registeredPlayerName } from '../auth/playerNames.js'
import { creatorSafetyKey } from '../moderation/publicContentSafety.js'
import { verifiedCupScoreAddress } from './cupVerifiedScoreRetirement.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { isVerifiedCup } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { readCupManifest } from './weeklyCupManifestStore.js'
import type { OrderedCupAttempt } from './cupOrderedAttempt.js'
import { SOLO_CUP_DIFFICULTY, validCupName } from '../../../../src/domain/race/cupLeaderboard.js'
import { awardWeeklyCupCompletion, registerPodiumCandidate } from './cupPodium.js'
import { changeCupProofVerification, type CupProofJobRef } from './cupProofAdmissionStore.js'
import { requireAdmittedCupProof, releaseResolvedCupProof } from './cupProofGate.js'
import { deriveVerifiedCupScore, finalCupProofRef, sameCupRoundReceipt, type VerifiedCupScore } from './cupVerifiedScore.js'

interface VerifiedCupRecord extends VerifiedCupScore {
  readonly id: string
  readonly leaderboardId: string
  readonly userId: string
  readonly kind: 'casual-cup-best'
  readonly name: string
  readonly creatorKey: string
  readonly moderated?: true
}

/** Same deterministic board/record identity used by the historical readers.
 * Ghosts remain separate bounded owner documents; only references are stored. */
async function candidateRecord(config: ApiConfig, ref: CupProofJobRef, week: number,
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

function sameScore(stored: VerifiedCupRecord, expected: VerifiedCupRecord): boolean {
  return stored.kind === expected.kind && stored.id === expected.id && stored.leaderboardId === expected.leaderboardId &&
    stored.userId === expected.userId && stored.projectionId === expected.projectionId &&
    stored.attemptId === expected.attemptId && stored.revision === expected.revision &&
    stored.physicsVersion === expected.physicsVersion && stored.car === expected.car &&
    stored.points === expected.points && stored.timeMs === expected.timeMs && stored.rankKey === expected.rankKey &&
    sameRounds(stored.rounds, expected.rounds)
}

async function readScore(config: ApiConfig, candidate: VerifiedCupRecord): Promise<VerifiedCupRecord | undefined> {
  try {
    const { resource, statusCode } = await withCosmosRetry(() => cosmosContainer(config, 'records')
      .item(candidate.id, candidate.leaderboardId).read<VerifiedCupRecord>({ consistencyLevel: 'Strong' }))
    if (statusCode === 404 && resource === undefined) return
    if (!resource) throw new Error('Missing official Cup score resource.')
    return resource
  } catch (error) {
    if (isNotFoundError(error)) return
    throw error
  }
}

/** One attempt per week until restart/withdrawal is integrated. Never replace
 * an unrelated, moderated, or withdrawn record to recover an acknowledgement. */
async function persistScore(config: ApiConfig, candidate: VerifiedCupRecord): Promise<void> {
  const existing = await readScore(config, candidate)
  if (existing) {
    if (!sameScore(existing, candidate)) throw new Error('Official Cup score conflicts with existing publication.')
    return
  }
  try {
    await withCosmosRetry(() => cosmosContainer(config, 'records').items.create(candidate))
  } catch (error) {
    const saved = await readScore(config, candidate)
    if (!saved || !sameScore(saved, candidate)) throw error
  }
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
  await awardWeeklyCupCompletion(config, ref.userId, final.week, ref)
  await acknowledgeScore(config, ref, score)
  return score
}


/** Legacy internal test/practice attempts are not competitive projections. */
export async function hasVerifiedScoring(config: ApiConfig, row: OrderedCupAttempt): Promise<boolean> {
  const manifest = await readCupManifest(config, row.attempt.week, 'Strong')
  if (!manifest || manifest.revision !== row.attempt.revision)
    throw new Error('Ordered Cup attempt revision differs from its manifest.')
  return isVerifiedCup(manifest.snapshot)
}

export async function projectCompletedVerifiedAttempt(config: ApiConfig, row: OrderedCupAttempt): Promise<void> {
  const final = finalCupProofRef(row)
  if (!row.retired && final && await hasVerifiedScoring(config, row)) await projectVerifiedCupScore(config, final)
}
