import { rewardStep } from '../progression/rewardFailure.js'
import { WEEKLY_CUP_XP, weeklyCupXpEligible } from '../../../../src/domain/progression/weeklyCupXp.js'
import { grantWeeklyCupXp } from './weeklyCupXp.js'
import { placementRewardForCup } from '../../../../src/domain/progression/weeklyPlacementReward.js'
import { resolveCupConfiguration } from './weeklyCupResolution.js'
import { closedCupCandidateWeek, CupFinalizingError, requireCupSettlementReady } from './cupEffectiveSchedule.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { digest } from '../tracks/trackBackup.js'
import { changeProgress } from '../progression/repository.js'
import { grantRacerCard, grantVintageSkin, type PlayerProgress } from '../progression/progress.js'
import type { VehicleSkinId } from '../../../../src/domain/progression/vehicleSkins.js'
import { PODIUM_CUP_START, weeklyCup, isWeeklyCupId, SOLO_WEEKLY_BOARD, SOLO_CUP_DIFFICULTY, type CupSubmission } from '../../../../src/domain/race/cupLeaderboard.js'

const skinGrants: Record<VehicleSkinId, (progress: PlayerProgress) => PlayerProgress> = {
  'yellow:vintage': grantVintageSkin,
}

type Difficulty = CupSubmission['difficulty']
type Candidate = { id: string; userId: string; kind: 'cup-podium-candidate'; week: number; difficulty: Difficulty; status: 'pending' | 'settled'; _etag?: string }
const candidateId = (week: number, difficulty: Difficulty) => `cup-podium:${week}:${difficulty}`
export const weeklyBoardPartition = (week: number, difficulty: Difficulty) => digest(JSON.stringify(['casual-cup', SOLO_WEEKLY_BOARD, difficulty, week]))
const playerRecord = (board: string, owner: string) => digest(JSON.stringify(['casual-cup-best', board, owner]))

/** Register discovery, not entitlement. A failed or withdrawn publication wins nothing. */
export async function registerPodiumCandidate(config: ApiConfig, userId: string, week: number, difficulty: Difficulty): Promise<void> {
  if (week < PODIUM_CUP_START) return
  if (difficulty !== SOLO_CUP_DIFFICULTY) throw new Error('Invalid solo podium category.')
  const row: Candidate = { id: candidateId(week, difficulty), userId, kind: 'cup-podium-candidate', week, difficulty, status: 'pending' }
  try { await withCosmosRetry(() => cosmosContainer(config, 'players').items.create(row)) }
  catch (error) { if (!isConflictError(error)) throw error }
}

/** The leaderboard publication must already be durable before this is called. */
export async function awardWeeklyCupCompletion(config: ApiConfig, userId: string, week: number): Promise<number | undefined> {
  if (!weeklyCupXpEligible(week)) return undefined
  await rewardStep('inventory', () => withCosmosRetry(() => changeProgress(config, userId, current => grantWeeklyCupXp(current, week))))
  return WEEKLY_CUP_XP.Common
}

async function readOptional<T>(read: () => Promise<{ resource?: T }>): Promise<T | undefined> {
  try { return (await withCosmosRetry(read)).resource }
  catch (error) { if (isNotFoundError(error)) return undefined; throw error }
}

export const WITHDRAWN_CUP_RANK = 'casual-cup-withdrawn-rank'

interface PodiumCounts { readonly entrants: number; readonly faster: number }

export function frozenCupCounts(times: readonly number[], timeMs: number): PodiumCounts {
  const faster = times.findIndex(time => time >= timeMs)
  if (faster < 0 || times[faster] !== timeMs) throw new Error('Result missing from frozen Cup standings.')
  return { entrants: times.length, faster }
}

/** Return denominator and strict-faster count from one partition query snapshot. */
async function readPodiumCounts(config: ApiConfig, board: string, car: string, timeMs: number): Promise<PodiumCounts> {
  const response = await withCosmosRetry(() => cosmosContainer(config, 'records').items.query<PodiumCounts>({
    query: 'SELECT VALUE { "entrants": COUNT(1), "faster": SUM(IIF(c.timeMs < @time, 1, 0)) } ' +
      'FROM c WHERE (c.kind = @live OR c.kind = @withdrawn) AND c.car = @car',
    parameters: [{ name: '@live', value: 'casual-cup-best' }, { name: '@withdrawn', value: WITHDRAWN_CUP_RANK },
      { name: '@car', value: car }, { name: '@time', value: timeMs }],
  }, { partitionKey: board }).fetchAll())
  const counts = response.resources[0]
  if (!counts || !Number.isSafeInteger(counts.entrants) || counts.entrants < 1 ||
      !Number.isSafeInteger(counts.faster) || counts.faster < 0 || counts.faster >= counts.entrants) {
    throw new Error('Invalid Cup standings counts.')
  }
  return counts
}

/** Closed withdrawals retain only the facts used to settle all finishers. */
export async function settlePodium(config: ApiConfig, userId: string, week: number, difficulty: Difficulty, now: number): Promise<string | null> {
  if (week < PODIUM_CUP_START) return null
  if (difficulty !== SOLO_CUP_DIFFICULTY) throw new Error('Invalid solo podium category.')
  const configuration = await resolveCupConfiguration(config, week)
  const cup = configuration.snapshot
  const frozenTimes = await requireCupSettlementReady(config, configuration, now)
  const board = weeklyBoardPartition(week, difficulty)
  const id = playerRecord(board, userId)
  const records = cosmosContainer(config, 'records')
  const result = await readOptional(() => records.item(id, board).read<{ id: string; kind: string; leaderboardId: string; timeMs: number; car?: string }>())
  if (!result) return null
  if (result.id !== id || !['casual-cup-best', WITHDRAWN_CUP_RANK].includes(result.kind) ||
      result.leaderboardId !== board || !Number.isSafeInteger(result.timeMs) || result.timeMs < 1) throw new Error('Invalid Cup result.')
  if (result.car !== cup.car) return null
  const { entrants, faster } = frozenTimes === undefined ?
    await rewardStep('standings', () => readPodiumCounts(config, board, cup.car, result.timeMs)) : frozenCupCounts(frozenTimes, result.timeMs)
  const reward = placementRewardForCup(cup, faster + 1, entrants)
  // Re-read progress after an ambiguous write. The week and permanent ownership keys make replay idempotent.
  const award = configuration.source === 'published' ? { ...reward.award, cupRevision: configuration.revision } : reward.award
  const updateProgress = (current: PlayerProgress): PlayerProgress => {
    const placement = current.racerCards?.find(card => card.week === week) ?? award
    const next = grantRacerCard(grantWeeklyCupXp(current, week, placement), award)
    return reward.skinId ? skinGrants[reward.skinId](next) : next
  }
  await rewardStep('inventory', () => withCosmosRetry(() => changeProgress(config, userId, updateProgress)))
  return reward.cardOutfitId
}

const PODIUM_RECONCILE_LIMIT = 25

export interface PodiumReconciliation {
  readonly recovered: number
  readonly finalizingWeeks: readonly number[]
  readonly more: boolean
}

export async function reconcilePodiumCandidates(config: ApiConfig, userId: string, now: number): Promise<PodiumReconciliation> {
  const players = cosmosContainer(config, 'players')
  const closedBefore = await closedCupCandidateWeek(config, now)
  await discoverFirstPodiumCandidate(config, userId, closedBefore, players)
  const pending = await withCosmosRetry(() => players.items.query<Candidate>({
    query: 'SELECT TOP 26 * FROM c WHERE c.kind = @kind AND c.status = @status AND c.week <= @closed ORDER BY c.week ASC',
    parameters: [{ name: '@kind', value: 'cup-podium-candidate' }, { name: '@status', value: 'pending' }, { name: '@closed', value: closedBefore }],
  }, { partitionKey: userId, maxItemCount: PODIUM_RECONCILE_LIMIT + 1 }).fetchAll())
  let recovered = 0
  const finalizingWeeks: number[] = []
  for (const row of pending.resources.slice(0, PODIUM_RECONCILE_LIMIT)) {
    if (row.userId !== userId || row.kind !== 'cup-podium-candidate' || row.status !== 'pending' || !row._etag ||
      !isWeeklyCupId(row.week) || row.week < PODIUM_CUP_START || row.difficulty !== SOLO_CUP_DIFFICULTY ||
      row.id !== candidateId(row.week, row.difficulty)) throw new Error('Invalid podium candidate.')
    const outcome = await reconcileCandidateReward(config, userId, row, now)
    if (outcome === 'finalizing') {
      finalizingWeeks.push(row.week)
      continue
    }
    if (outcome === 'rewarded') recovered++
    const { _etag, ...document } = row
    try {
      await rewardStep('settlement', () => withCosmosRetry(() => players.item(row.id, userId).replace({ ...document, status: 'settled' },
        { accessCondition: { type: 'IfMatch', condition: _etag } })))
    }
    catch (error) { if (!isPreconditionFailedError(error)) throw error }
  }
  return { recovered, finalizingWeeks, more: pending.resources.length > PODIUM_RECONCILE_LIMIT }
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
