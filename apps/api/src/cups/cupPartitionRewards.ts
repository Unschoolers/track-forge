import { decodeStoredCupManifest, type CupManifest } from './cupManifestRecord.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { PODIUM_SETTLEMENT_GRACE_MS, isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import { isVerifiedCup } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { createCupRepository } from './cupPartitionRepository.js'
import { partitionSelection, requirePartitionGate } from './cupPartitionParticipant.js'
import { completionId, type CompletionIntent } from './cupCompletionIntent.js'
import { verifiedCupScoreAddress, type ScoreAddress } from './cupBoardIdentity.js'
import type { StoredScore } from './cupVerifiedScoreRetirement.js'
import { UNRANKED_CUP_RETIREMENT, WITHDRAWN_CUP_RANK } from './cupScoreRecordKinds.js'
import { CupFinalizingError } from './cupEffectiveSchedule.js'
import { isDigest } from '../tracks/trackBackup.js'
import { cupOwnerRewardFence, markCupCompletionChecked, cupOwnerInventoryId } from './cupOwnerInventory.js'
import { changeFencedProgress } from '../progression/repository.js'
import { grantWeeklyCupXp } from './weeklyCupXp.js'
import { usesCupPartition } from './cupStorageLocation.js'
import type { OrderedAttemptRef } from './cupOrderedAttempt.js'

async function rewardEvidence(config: ApiConfig, ref: OrderedAttemptRef) {
  const repository = createCupRepository(config, ref.week)
  const gate = await requirePartitionGate(repository, ref.week)
  const selection = await partitionSelection(repository, gate)
  if (!isVerifiedCup(selection.snapshot)) throw new Error('Invalid Cup reward selection.')
  const id = completionId(ref)
  const intent = (await repository.read<CompletionIntent>(id, gate.sessionToken))?.document
  if (intent && (intent.id !== id || intent.kind !== 'cup-completion-intent' || intent.ttl !== -1 ||
      intent.userId !== ref.userId || intent.week !== ref.week || intent.revision !== selection.revision ||
      !isDigest(intent.projectionId))) throw new Error('Invalid Cup completion entitlement.')
  return { repository, gate, selection, intent }
}

/** Frozen gate and score read share the gate's session token. A withdrawn
 * rank can settle; an erased rank and an unfinished attempt cannot. */
export async function readPartitionedPlacement(config: ApiConfig, ref: OrderedAttemptRef, now: number) {
  const { repository, gate, selection, intent } = await rewardEvidence(config, ref)
  const finalization = gate.document.state.finalization
  if (!finalization || finalization.frozenTimes === undefined ||
      now < gate.document.effectiveWindow.endsAt + PODIUM_SETTLEMENT_GRACE_MS) throw new CupFinalizingError()
  if (finalization.revision !== selection.revision || finalization.endsAt !== gate.document.effectiveWindow.endsAt)
    throw new Error('Cup settlement identity conflicts.')
  const address = verifiedCupScoreAddress(ref.userId, ref.week)
  const score = (await repository.read<StoredScore>(address.id, gate.sessionToken))?.document
  if (!score || score.kind === UNRANKED_CUP_RETIREMENT || score.erased) return null
  if (!intent) throw new Error('Missing Cup completion entitlement.')
  const timeMs = placementTime(score, address, ref, selection)
  const stored = await repository.read<CupManifest>('manifest', gate.sessionToken)
  if (!stored) throw new Error('Missing Cup reward selection.')
  const manifest = decodeStoredCupManifest({ ...stored.document, _etag: stored.etag }, ref.week)
  if (manifest.revision !== selection.revision) throw new Error('Cup reward selection changed.')
  return { configuration: selection, timeMs, frozenTimes: finalization.frozenTimes, racerReward: manifest.racerReward }
}

function placementTime(score: StoredScore, address: ScoreAddress, ref: OrderedAttemptRef,
  selection: Awaited<ReturnType<typeof partitionSelection>>): number {
  if (score.id !== address.id || score.leaderboardId !== address.leaderboardId ||
      (score.kind !== 'casual-cup-best' && score.kind !== WITHDRAWN_CUP_RANK) ||
      (score.kind === 'casual-cup-best' && (score.userId !== ref.userId || score.revision !== selection.revision)) ||
      score.car !== selection.snapshot.car || typeof score.timeMs !== 'number' ||
      !Number.isSafeInteger(score.timeMs) || score.timeMs <= 0) throw new Error('Invalid Cup placement entitlement.')
  return score.timeMs
}

async function reconcileCompletion(config: ApiConfig, ref: OrderedAttemptRef, now: number) {
  const { intent, gate } = await rewardEvidence(config, ref)
  if (intent) {
    await changeFencedProgress(config, ref.userId, current => grantWeeklyCupXp(current, ref.week),
      () => cupOwnerRewardFence(config, ref))
  }
  const terminal = !!intent || gate.document.state.finalization?.frozenTimes !== undefined
  await markCupCompletionChecked(config, ref, terminal, now)
  return Boolean(intent)
}

const LIMIT = 10
async function ownerPage(config: ApiConfig, userId: string, checked: boolean, limit: number) {
  const order = checked ? 'IS_DEFINED(c.completionCheckedAt) ORDER BY c.completionCheckedAt ASC' :
    'NOT IS_DEFINED(c.completionCheckedAt) ORDER BY c.week ASC'
  const result = await withCosmosRetry(() => cosmosContainer(config, 'players').items.query<{ id: string; week: number; userId: string }>({
    query: `SELECT TOP ${limit} c.id,c.week,c.userId FROM c WHERE c.kind = @kind AND NOT IS_DEFINED(c.erased) AND NOT IS_DEFINED(c.completionDelivered) AND ${order}`,
    parameters: [{ name: '@kind', value: 'cup-owner-inventory' }],
  }, { partitionKey: userId, maxItemCount: limit }).fetchAll())
  if (result.resources.length > limit || result.resources.some(row => row.userId !== userId ||
      !isWeeklyCupId(row.week) || !usesCupPartition(row.week) || row.id !== cupOwnerInventoryId(row.week)))
    throw new Error('Invalid Cup completion discovery inventory.')
  return result.resources
}

/** Discovery only; progression receipts remain the idempotent grant ledger.
 * Unfinished attempts rotate instead of starving older accepted intents. */
export async function reconcilePartitionedCompletions(config: ApiConfig, userId: string, now: number) {
  const first = await ownerPage(config, userId, false, LIMIT + 1)
  const rows = first.length > LIMIT ? first : [...first, ...await ownerPage(config, userId, true, LIMIT + 1 - first.length)]
  let recovered = 0
  for (const row of rows.slice(0, LIMIT)) {
    if (await reconcileCompletion(config, { userId, week: row.week }, now)) recovered++
  }
  return { recovered, more: rows.length > LIMIT }
}
