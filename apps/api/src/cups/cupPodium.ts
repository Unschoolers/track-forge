import { resolveAccountKind } from '../auth/identityStore.js'
import { requireRegisteredReward } from '../progression/rewardEligibility.js'
import { releaseRacer } from '../admin/racerStore.js'
import type { OperationInput } from '@azure/cosmos'
import { FIRST_PARTITIONED_CUP_START } from './cupPartitionCalendar.js'
import { usesCupPartition } from './cupStorageLocation.js'
import { claimPartitionedPlacement, reconcilePartitionedCompletions } from './cupPartitionRewards.js'
import { cupOwnerRewardFence } from './cupOwnerInventory.js'
import { cupExtraReward, isVerifiedCup } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { readOrderedCupAttempt } from './cupOrderedAttemptStore.js'
import { UNRANKED_CUP_RETIREMENT, WITHDRAWN_CUP_RANK } from './cupScoreRecordKinds.js'
import { rewardStep } from '../progression/rewardFailure.js'
import { WEEKLY_CUP_XP, weeklyCupXpEligible } from '../../../../src/domain/progression/weeklyCupXp.js'
import { grantWeeklyCupRewards } from './weeklyCupXp.js'
import { eligibleSeason } from '../billing/season.js'
import { acceptedCupSeason, cupSeasonAcceptance } from './cupSeasonEntitlement.js'
import type { SeasonDefinition } from '../../../../src/domain/progression/seasonDefinition.js'
import { placementRewardForCup } from '../../../../src/domain/progression/weeklyPlacementReward.js'
import { resolveCupConfiguration } from './weeklyCupResolution.js'
import { closedCupCandidateWeek, CupFinalizingError, requireCupSettlementReady } from './cupEffectiveSchedule.js'
import { requirePartitionSession } from '../infrastructure/partitionSessionFence.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { candidateId, weeklyBoardPartition, playerRecord } from './cupBoardIdentity.js'
export { weeklyBoardPartition } from './cupBoardIdentity.js'
import { writePlayerOwnerBatch } from '../infrastructure/playerOwnerBatch.js'
import { pendingCupProofFence, type CupProofJobRef } from './cupProofAdmissionStore.js'
import { changeFencedProgress, changeProgress } from '../progression/repository.js'
import { grantRacerCard, grantVintageSkin, grantVehicleSkin, type PlayerProgress } from '../progression/progress.js'
import { VINTAGE_SKIN_ID } from '../../../../src/domain/progression/vehicleSkinId.js'
import { PODIUM_CUP_START, weeklyCup, isWeeklyCupId, SOLO_CUP_DIFFICULTY, type CupSubmission } from '../../../../src/domain/race/cupLeaderboard.js'

type Difficulty = CupSubmission['difficulty']
type Candidate = { id: string; userId: string; kind: 'cup-podium-candidate'; week: number; difficulty: Difficulty; status: 'pending' | 'settled'; lastCheckedAt?: number; _etag?: string }

/** Register discovery, not entitlement. A failed or withdrawn publication wins nothing. */
export async function registerPodiumCandidate(config: ApiConfig, userId: string, week: number, difficulty: Difficulty, proof?: CupProofJobRef): Promise<void> {
  if (week < PODIUM_CUP_START) return
  if (difficulty !== SOLO_CUP_DIFFICULTY) throw new Error('Invalid solo podium category.')
  const row: Candidate = { id: candidateId(week, difficulty), userId, kind: 'cup-podium-candidate', week, difficulty, status: 'pending' }
  if (proof) return registerFencedCandidate(config, row, proof)
  try { await withCosmosRetry(() => cosmosContainer(config, 'players').items.create(row)) }
  catch (error) { if (!isConflictError(error)) throw error }
}

async function registerFencedCandidate(config: ApiConfig, row: Candidate, proof: CupProofJobRef): Promise<void> {
  if (proof.userId !== row.userId) throw new Error('Cup candidate owner differs from proof.')
  const players = cosmosContainer(config, 'players')
  for (let attempt = 0; attempt < 5; attempt++) {
    const guard = await pendingCupProofFence(config, proof, row.week)
    const existing = await readOptional(() => players.item(row.id, row.userId).read<Candidate>())
    if (existing) {
      if (existing.id !== row.id || existing.userId !== row.userId || existing.kind !== row.kind ||
          existing.week !== row.week || existing.difficulty !== row.difficulty)
        throw new Error('Cup candidate identity conflicts.')
      return
    }
    if (await writePlayerOwnerBatch(config, row.userId, [guard,
      { operationType: 'Create', resourceBody: JSON.parse(JSON.stringify(row)) }])) return
  }
  throw new Error('Cup candidate changed repeatedly during publication.')
}

/** The leaderboard publication must already be durable before this is called. */
export async function awardWeeklyCupCompletion(config: ApiConfig, userId: string, week: number, proof?: CupProofJobRef, forgeAcceptedAt?: number): Promise<number | undefined> {
  await requireRegisteredReward(config, userId)
  if (!weeklyCupXpEligible(week)) return undefined
  const acceptance = await cupSeasonAcceptance(config, forgeAcceptedAt)
  const forgeSeason = await eligibleSeason(config, userId, await acceptedCupSeason(config, acceptance))
  const update = (current: PlayerProgress) => grantWeeklyCupRewards(current, week, acceptance.forgeAcceptedAt, undefined, forgeSeason)
  if (proof) {
    if (proof.userId !== userId) throw new Error('Cup XP owner differs from proof.')
    await rewardStep('inventory', () => changeFencedProgress(config, userId, update,
      () => pendingCupProofFence(config, proof, week)))
  } else await rewardStep('inventory', () => withCosmosRetry(() => changeProgress(config, userId, update)))
  return WEEKLY_CUP_XP.Common
}

async function readOptional<T>(read: () => Promise<{ resource?: T }>): Promise<T | undefined> {
  try { return (await withCosmosRetry(read)).resource }
  catch (error) { if (isNotFoundError(error)) return undefined; throw error }
}

export { WITHDRAWN_CUP_RANK } from './cupScoreRecordKinds.js'

interface PodiumCounts { readonly entrants: number; readonly faster: number }

export function frozenCupCounts(times: readonly number[], timeMs: number): PodiumCounts {
  const faster = times.findIndex(time => time >= timeMs)
  if (faster < 0 || times[faster] !== timeMs) throw new Error('Result missing from frozen Cup standings.')
  return { entrants: times.length, faster }
}

/** Return denominator and strict-faster count from one partition query snapshot. */
async function readPodiumCounts(config: ApiConfig, board: string, car: string, timeMs: number, sessionToken: string): Promise<PodiumCounts> {
  const response = await withCosmosRetry(() => cosmosContainer(config, 'records').items.query<PodiumCounts>({
    query: 'SELECT VALUE { "entrants": COUNT(1), "faster": SUM(IIF(c.timeMs < @time, 1, 0)) } ' +
      'FROM c WHERE (c.kind = @live OR c.kind = @withdrawn) AND c.car = @car',
    parameters: [{ name: '@live', value: 'casual-cup-best' }, { name: '@withdrawn', value: WITHDRAWN_CUP_RANK },
      { name: '@car', value: car }, { name: '@time', value: timeMs }],
  }, { partitionKey: board, sessionToken }).fetchAll())
  const counts = response.resources[0]
  if (!counts || !Number.isSafeInteger(counts.entrants) || counts.entrants < 1 ||
      !Number.isSafeInteger(counts.faster) || counts.faster < 0 || counts.faster >= counts.entrants) {
    throw new Error('Invalid Cup standings counts.')
  }
  return counts
}

/** Closed withdrawals retain only the facts used to settle all finishers. */
export async function settlePodium(config: ApiConfig, userId: string, week: number, difficulty: Difficulty, now: number): Promise<string | null> {
  await requireRegisteredReward(config, userId)
  if (week < PODIUM_CUP_START) return null
  if (difficulty !== SOLO_CUP_DIFFICULTY) throw new Error('Invalid solo podium category.')
  if (usesCupPartition(week)) return settlePartitionedPodium(config, { userId, week }, now)
  const configuration = await resolveCupConfiguration(config, week)
  const cup = configuration.snapshot
  const frozenTimes = await requireCupSettlementReady(config, configuration, now)
  const board = weeklyBoardPartition(week, difficulty)
  const id = playerRecord(board, userId)
  const records = cosmosContainer(config, 'records')
  const sessionToken = await requirePartitionSession(records, 'leaderboardId', board)
  const result = await readOptional(() => records.item(id, board).read<{ id: string; kind: string; leaderboardId: string; timeMs: number; car?: string; erased?: true }>({ sessionToken }))
  if (!result) return null
  if (result.kind === UNRANKED_CUP_RETIREMENT && result.id === id && result.leaderboardId === board) return null
  if (result.id !== id || !['casual-cup-best', WITHDRAWN_CUP_RANK].includes(result.kind) ||
      result.leaderboardId !== board || !Number.isSafeInteger(result.timeMs) || result.timeMs < 1) throw new Error('Invalid Cup result.')
  if (result.car !== cup.car || result.erased === true) return null
  const { entrants, faster } = frozenTimes === undefined ?
    await rewardStep('standings', () => readPodiumCounts(config, board, cup.car, result.timeMs, sessionToken)) : frozenCupCounts(frozenTimes, result.timeMs)
  const reward = placementRewardForCup(cup, faster + 1, entrants)
  await grantPodiumProgress(config, userId, configuration, reward, { now })
  return reward.cardOutfitId
}

async function settlePartitionedPodium(config: ApiConfig, ref: { userId: string; week: number }, now: number) {
  const placement = await claimPartitionedPlacement(config, ref, now)
  if (!placement) return null
  const { configuration, frozenTimes, timeMs, racerReward, forgeAcceptedAt, forgeSeason } = placement
  const { entrants, faster } = frozenCupCounts(frozenTimes, timeMs)
  const reward = placementRewardForCup({ ...configuration.snapshot, extraReward: cupExtraReward(configuration) }, faster + 1, entrants, racerReward)
  if (racerReward) await releaseRacer(racerReward)
  await grantPodiumProgress(config, ref.userId, configuration, reward, { now, forgeAcceptedAt, forgeSeason })
  return reward.cardOutfitId
}

function hasCompletedCupAttempt(row: import('./cupOrderedAttempt.js').OrderedCupAttempt): boolean {
  return row.receipts.length === row.attempt.rounds.length || (row.completedAttemptIds?.length ?? 0) > 0
}

async function verifiedPodiumFence(config: ApiConfig, userId: string,
  configuration: Awaited<ReturnType<typeof resolveCupConfiguration>>): Promise<OperationInput> {
  const stored = await readOrderedCupAttempt(config, { userId, week: configuration.snapshot.week })
  if (!stored || stored.row.erasing || stored.row.attempt.revision !== configuration.revision ||
      !hasCompletedCupAttempt(stored.row))
    throw new Error('Verified Cup attempt no longer authorizes settlement.')
  return { operationType: 'Patch', id: stored.row.id, ifMatch: stored.etag, resourceBody: {
    condition: `FROM c WHERE c._etag = ${JSON.stringify(stored.etag)} AND NOT IS_DEFINED(c.erasing)`,
    operations: [{ op: 'set', path: '/issuedCount', value: stored.row.issuedCount }],
  } }
}

async function grantPodiumProgress(config: ApiConfig, userId: string,
  configuration: Awaited<ReturnType<typeof resolveCupConfiguration>>, reward: ReturnType<typeof placementRewardForCup>, { now, forgeAcceptedAt, forgeSeason }: { now: number; forgeAcceptedAt?: number | undefined; forgeSeason?: SeasonDefinition | undefined }): Promise<void> {
  await requireRegisteredReward(config, userId)
  const week = configuration.snapshot.week
  // The week and permanent ownership keys make replay idempotent.
  const award = configuration.source === 'published' ? { ...reward.award, cupRevision: configuration.revision } : reward.award
  const updateProgress = (current: PlayerProgress): PlayerProgress => {
    const placement = current.racerCards?.find(card => card.week === week) ?? award
    const next = grantRacerCard(grantWeeklyCupRewards(current, week, forgeAcceptedAt, placement, forgeSeason), award)
    if (reward.skinId === VINTAGE_SKIN_ID) return grantVintageSkin(next)
    return reward.skinId ? grantVehicleSkin(next, reward.skinId) : next
  }
  if (usesCupPartition(week)) {
    await rewardStep('inventory', () => changeFencedProgress(config, userId, updateProgress,
      () => cupOwnerRewardFence(config, { userId, week }), { now, cupSkinId: reward.skinId }))
  } else if (isVerifiedCup(configuration.snapshot)) {
    await rewardStep('inventory', () => changeFencedProgress(config, userId, updateProgress,
      () => verifiedPodiumFence(config, userId, configuration), { now, cupSkinId: reward.skinId }))
  } else await rewardStep('inventory', () => withCosmosRetry(() => changeProgress(config, userId, updateProgress, undefined, { now, cupSkinId: reward.skinId })))
}

const PODIUM_RECONCILE_LIMIT = 25

export interface PodiumReconciliation {
  readonly recovered: number
  readonly finalizingWeeks: readonly number[]
  readonly more: boolean
}

export async function reconcilePodiumCandidates(config: ApiConfig, userId: string, now: number): Promise<PodiumReconciliation> {
  if (await resolveAccountKind(config, userId) === 'guest') return { recovered: 0, finalizingWeeks: [], more: false }
  const players = cosmosContainer(config, 'players')
  const closedBefore = await closedCupCandidateWeek(config, now)
  await discoverFirstPodiumCandidate(config, userId, closedBefore, players)
  const pending = await pendingCandidates(players, userId, closedBefore)
  let recovered = 0
  const finalizingWeeks: number[] = []
  const unique = new Map(pending.map(row => [row.id, row]))
  for (const row of [...unique.values()].slice(0, PODIUM_RECONCILE_LIMIT)) {
    assertCandidate(row, userId)
    if (row.status !== 'pending') throw new Error('Invalid pending podium candidate.')
    const outcome = await reconcileCandidateReward(config, userId, row, now)
    const settled = await rewardStep('settlement', () => persistCandidateOutcome(players, row, outcome !== 'finalizing', now))
    if (!settled) finalizingWeeks.push(row.week)
    if (outcome === 'rewarded') recovered++
  }
  const completion = now >= FIRST_PARTITIONED_CUP_START ? await reconcilePartitionedCompletions(config, userId, now) : { recovered: 0, more: false }
  return { recovered: recovered + completion.recovered, finalizingWeeks, more: pending.length > PODIUM_RECONCILE_LIMIT || completion.more }
}

type CandidateContainer = ReturnType<typeof cosmosContainer>
type StoredCandidate = Candidate & { _etag: string }

function assertCandidate(row: Candidate | undefined, userId: string): asserts row is StoredCandidate {
  if (!row || row.userId !== userId || row.kind !== 'cup-podium-candidate' || !row._etag ||
      !isWeeklyCupId(row.week) || row.week < PODIUM_CUP_START || row.difficulty !== SOLO_CUP_DIFFICULTY ||
      row.id !== candidateId(row.week, row.difficulty) ||
      (row.status !== 'pending' && row.status !== 'settled') ||
      (row.lastCheckedAt !== undefined && (!Number.isSafeInteger(row.lastCheckedAt) || row.lastCheckedAt < 0)))
    throw new Error('Invalid podium candidate.')
}

async function candidatePage(players: CandidateContainer, userId: string, closedBefore: number, limit: number, checked: boolean) {
  const filter = checked ? 'IS_DEFINED(c.lastCheckedAt) ORDER BY c.lastCheckedAt ASC' : 'NOT IS_DEFINED(c.lastCheckedAt) ORDER BY c.week ASC'
  const response = await withCosmosRetry(() => players.items.query<Candidate>({
    query: `SELECT TOP ${limit} * FROM c WHERE c.kind = @kind AND c.status = @status AND c.week <= @closed AND ${filter}`,
    parameters: [{ name: '@kind', value: 'cup-podium-candidate' }, { name: '@status', value: 'pending' }, { name: '@closed', value: closedBefore }],
  }, { partitionKey: userId, maxItemCount: limit }).fetchAll())
  return response.resources
}

async function pendingCandidates(players: CandidateContainer, userId: string, closedBefore: number): Promise<Candidate[]> {
  const limit = PODIUM_RECONCILE_LIMIT + 1
  const fresh = await candidatePage(players, userId, closedBefore, limit, false)
  if (fresh.length >= limit) return fresh
  // Newly discovered work first; then least recently checked work. The durable
  // timestamp rotates blocked candidates across calls, even after restart.
  const checked = await candidatePage(players, userId, closedBefore, limit - fresh.length, true)
  return [...fresh, ...checked]
}

async function replaceCandidate(players: CandidateContainer, current: StoredCandidate, next: Candidate): Promise<StoredCandidate | undefined> {
  try {
    await withCosmosRetry(() => players.item(current.id, current.userId).replace(next,
      { accessCondition: { type: 'IfMatch', condition: current._etag } }))
    return undefined
  } catch (error) {
    // Confirm raw Cosmos 412 before rewardStep wraps it. This also covers
    // an ambiguous successful replacement followed by a stale-ETag retry.
    if (!isPreconditionFailedError(error)) throw error
    const saved = await readOptional(() => players.item(current.id, current.userId).read<Candidate>())
    assertCandidate(saved, current.userId)
    if (saved.id !== current.id) throw new Error('Podium candidate identity changed.')
    return saved
  }
}

function persistedOutcome(current: StoredCandidate, settle: boolean, checkedAt: number): boolean | undefined {
  if (current.status === 'settled') return true
  if (!settle && (current.lastCheckedAt ?? 0) >= checkedAt) return false
  return undefined
}

async function persistCandidateOutcome(players: CandidateContainer, original: StoredCandidate, settle: boolean, now: number): Promise<boolean> {
  let current = original
  const checkedAt = Math.max(now, (original.lastCheckedAt ?? 0) + 1)
  for (let attempt = 0; attempt <= 5; attempt++) {
    const persisted = persistedOutcome(current, settle, checkedAt)
    if (persisted !== undefined) return persisted
    if (attempt === 5) break
    const { _etag, ...document } = current
    const next: Candidate = { ...document, status: settle ? 'settled' : 'pending',
      lastCheckedAt: Math.max(checkedAt, current.lastCheckedAt ?? 0) }
    const saved = await replaceCandidate(players, current, next)
    if (!saved) return settle
    current = saved
  }
  throw new Error('Podium candidate changed repeatedly. Retry reconciliation.')
}

async function reconcileCandidateReward(config: ApiConfig, userId: string, row: Candidate, now: number) {
  try {
    return await settlePodium(config, userId, row.week, row.difficulty, now) ? 'rewarded' : 'no-result'
  } catch (error) {
    if (error instanceof CupFinalizingError) return 'finalizing'
    throw error
  }
}

async function discoverFirstPodiumCandidate(config: ApiConfig, userId: string, closedBefore: number, players: ReturnType<typeof cosmosContainer>): Promise<void> {
  // The first Cup existed before candidate registration shipped. Discover the
  // authenticated player's existing result once, then use normal reconciliation.
  if (closedBefore >= PODIUM_CUP_START) {
    const firstId = candidateId(PODIUM_CUP_START, SOLO_CUP_DIFFICULTY)
    const existing = await readOptional(() => players.item(firstId, userId).read<Candidate>())
    if (!existing) {
      const board = weeklyBoardPartition(PODIUM_CUP_START, SOLO_CUP_DIFFICULTY)
      const resultId = playerRecord(board, userId)
      const result = await readOptional(() => cosmosContainer(config, 'records').item(resultId, board)
        .read<{ id: string; leaderboardId: string; kind: string; car?: string }>())
      if (result && result.id === resultId && result.leaderboardId === board &&
          result.kind === 'casual-cup-best' && result.car === weeklyCup(PODIUM_CUP_START).car) {
        await registerPodiumCandidate(config, userId, PODIUM_CUP_START, SOLO_CUP_DIFFICULTY)
      }
    }
  }
}
