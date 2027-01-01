import { resolveAccountKind } from '../auth/identityStore.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { PODIUM_SETTLEMENT_GRACE_MS, isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import { eligibleSeason } from '../billing/season.js'
import { acceptedCupSeason, cupHasSeason } from './cupSeasonEntitlement.js'
import { isVerifiedCup } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { createCupRepository } from './cupPartitionRepository.js'
import { PARTITION_RETRIES, partitionSelectionWithReward, requirePartitionGate } from './cupPartitionParticipant.js'
import { cupTargets } from '../../../../src/domain/race/mixedCup.js'
import { periodIds } from '../../../../src/domain/progression/quests.js'
import { creditQuestDay, verifiedQuestSeason } from '../progression/featuredQuestProgress.js'
import { applyCupDriftProgress } from '../progression/driftCupProgress.js'
import { completionId, validCompletionIntent, type CompletionIntent } from './cupCompletionIntent.js'
import { verifiedCupScoreAddress, type ScoreAddress } from './cupBoardIdentity.js'
import type { StoredScore } from './cupVerifiedScoreRetirement.js'
import { UNRANKED_CUP_RETIREMENT, WITHDRAWN_CUP_RANK } from './cupScoreRecordKinds.js'
import { CupFinalizingError } from './cupEffectiveSchedule.js'
import { cupOwnerRewardFence, markCupCompletionChecked, cupOwnerInventoryId } from './cupOwnerInventory.js'
import { changeFencedProgress } from '../progression/repository.js'
import { grantWeeklyCupRewards } from './weeklyCupXp.js'
import { usesCupPartition } from './cupStorageLocation.js'
import type { OrderedAttemptRef } from './cupOrderedAttempt.js'
import type { CupManifest } from './cupManifestRecord.js'
import type { ObservedCupGate } from './cupPartitionSchedule.js'
import { validStoredCupTime } from './cupScoreTime.js'

async function rewardEvidence(config: ApiConfig, ref: OrderedAttemptRef) {
  const repository = createCupRepository(config, ref.week)
  const gate = await requirePartitionGate(repository, ref.week)
  const { configuration: selection, manifest } = await partitionSelectionWithReward(repository, gate)
  if (!isVerifiedCup(selection.snapshot)) throw new Error('Invalid Cup reward selection.')
  const id = completionId(ref)
  const intent = (await repository.read<CompletionIntent>(id, gate.sessionToken))?.document
  if (intent && !validCompletionIntent(intent, ref, selection.revision)) throw new Error('Invalid Cup completion entitlement.')
  const forgeSeason = intent ? await eligibleSeason(config, ref.userId, await acceptedCupSeason(config, intent)) : undefined
  return { repository, gate, selection, intent, manifest, forgeSeason }
}

/** Frozen gate and score read share the gate's session token. A withdrawn
 * rank can settle; an erased rank and an unfinished attempt cannot. */
async function preparePartitionedPlacement(config: ApiConfig, ref: OrderedAttemptRef, now: number) {
  const { repository, gate, selection, intent, manifest, forgeSeason } = await rewardEvidence(config, ref)
  const frozenTimes = settlementTimes(gate, selection.revision, now)
  const address = verifiedCupScoreAddress(ref.userId, ref.week)
  const score = (await repository.read<StoredScore>(address.id, gate.sessionToken))?.document
  if (!score || score.kind === UNRANKED_CUP_RETIREMENT || score.erased) return null
  if (!intent) throw new Error('Missing Cup completion entitlement.')
  const timeMs = placementTime(score, address, ref, selection)
  return { repository, manifest, placement: { configuration: selection, timeMs, frozenTimes, racerReward: manifest.racerReward,
    ...(intent.forgeAcceptedAt === undefined ? {} : { forgeAcceptedAt: intent.forgeAcceptedAt }),
    ...(forgeSeason ? { forgeSeason } : {}) } }
}

function settlementTimes(gate: ObservedCupGate, revision: string, now: number) {
  const { effectiveWindow: { endsAt }, state: { finalization } } = gate.document
  if (finalization?.frozenTimes === undefined || now < endsAt + PODIUM_SETTLEMENT_GRACE_MS) throw new CupFinalizingError()
  if (finalization.revision !== revision || finalization.endsAt !== endsAt) throw new Error('Cup settlement identity conflicts.')
  return finalization.frozenTimes
}

/** Pin the exact selection before releasing artwork or writing any placement award. */
export async function claimPartitionedPlacement(config: ApiConfig, ref: OrderedAttemptRef, now: number) {
  for (let retry = 0; retry < PARTITION_RETRIES; retry++) {
    const evidence = await preparePartitionedPlacement(config, ref, now)
    if (!evidence) return null
    const { repository, manifest, placement } = evidence
    if (manifest.racerAwardDistribution === 'started') return placement
    const { _etag, ...document } = manifest
    const next: CupManifest = { ...document, racerAwardDistribution: 'started' }
    if (await repository.commit([{ kind: 'replace', etag: _etag, document: next }]))
      return placement
  }
  throw new CupFinalizingError()
}

function placementTime(score: StoredScore, address: ScoreAddress, ref: OrderedAttemptRef,
  selection: Awaited<ReturnType<typeof partitionSelectionWithReward>>['configuration']): number {
  if (score.id !== address.id || score.leaderboardId !== address.leaderboardId ||
      (score.kind !== 'casual-cup-best' && score.kind !== WITHDRAWN_CUP_RANK) ||
      (score.kind === 'casual-cup-best' && (score.userId !== ref.userId || score.revision !== selection.revision)) ||
      score.car !== selection.snapshot.car || score.timing !== selection.snapshot.timing ||
      !validStoredCupTime(score.timeMs, selection.snapshot.timing)) throw new Error('Invalid Cup placement entitlement.')
  return score.timeMs
}

async function reconcileCompletion(config: ApiConfig, ref: OrderedAttemptRef, now: number) {
  const { intent, gate, forgeSeason, selection } = await rewardEvidence(config, ref)
  let granted = false
  if (intent) {
    // A Cup can straddle seasons. Its original catch-up level and today's quests have different clocks.
    const today = intent.driftRounds?.some(round => periodIds(round.occurredAt).daily === periodIds(now).daily)
    const dailySeason = today ? await verifiedQuestSeason(config, ref.userId, now) : undefined
    await changeFencedProgress(config, ref.userId, current => {
      const rewarded = grantWeeklyCupRewards(current, ref.week, intent.forgeAcceptedAt, undefined, forgeSeason)
      const credited = (intent.driftRounds ?? []).reduce((progress, fact) => applyCupDriftProgress(progress, fact, now), rewarded)
      const next = creditQuestDay(rewarded, credited, now, dailySeason)
      granted = next !== current
      return next
    }, () => cupOwnerRewardFence(config, ref), { now, ...(intent.driftRounds?.length ? { verifiedQuestProgress: true } : {}) })
  }
  const { effectiveWindow, state } = gate.document
  // A previously delivered XP award does not close a Cup that still overlaps the Pass.
  const driftCup = selection.snapshot.calibration && cupTargets(selection.snapshot.calibration).some(target => target.kind === 'drift')
  const terminal = state.finalization?.frozenTimes !== undefined ||
    Boolean(!driftCup && intent && (intent.forgeAcceptedAt !== undefined || !await cupHasSeason(config, effectiveWindow)))
  await markCupCompletionChecked(config, ref, terminal, now)
  return granted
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
  if (await resolveAccountKind(config, userId) === 'guest') return { recovered: 0, more: false }
  const first = await ownerPage(config, userId, false, LIMIT + 1)
  const rows = first.length > LIMIT ? first : [...first, ...await ownerPage(config, userId, true, LIMIT + 1 - first.length)]
  let recovered = 0
  for (const row of rows.slice(0, LIMIT)) {
    if (await reconcileCompletion(config, { userId, week: row.week }, now)) recovered++
  }
  return { recovered, more: rows.length > LIMIT }
}

