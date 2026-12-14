import { placementRewardForCup } from '../../../src/domain/progression/weeklyPlacementReward.js'
import { resolveCupConfiguration } from './weeklyCupResolution.js'
import { cosmosContainer } from './cloudCosmos.js'
import type { ApiConfig } from './config.js'
import { HttpError } from './http.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from './cosmosErrors.js'
import { digest } from './trackBackup.js'
import { changeProgress } from './repository.js'
import { grantCollectibleOutfit, grantRacerCard, grantVintageSkin, type PlayerProgress } from './progress.js'
import type { VehicleSkinId } from '../../../src/domain/progression/vehicleSkins.js'
import { PODIUM_CUP_START, PODIUM_SETTLEMENT_GRACE_MS, weeklyCup, isWeeklyCupId, SOLO_WEEKLY_BOARD, SOLO_CUP_DIFFICULTY, type CupSubmission } from '../../../src/domain/race/cupLeaderboard.js'

const skinGrants: Record<VehicleSkinId, (progress: PlayerProgress) => PlayerProgress> = {
  'yellow:vintage': grantVintageSkin,
}

type Difficulty = CupSubmission['difficulty']
type Candidate = { id: string; userId: string; kind: 'cup-podium-candidate'; week: number; difficulty: Difficulty; status: 'pending' | 'settled'; _etag?: string }
const candidateId = (week: number, difficulty: Difficulty) => 'cup-podium:' + week + ':' + difficulty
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

async function readOptional<T>(read: () => Promise<{ resource?: T }>): Promise<T | undefined> {
  try { return (await withCosmosRetry(read)).resource }
  catch (error) { if (isNotFoundError(error)) return undefined; throw error }
}

export const WITHDRAWN_CUP_RANK = 'casual-cup-withdrawn-rank'

/** Closed withdrawals retain only the facts used to settle all finishers. */
export async function settlePodium(config: ApiConfig, userId: string, week: number, difficulty: Difficulty, now: number): Promise<string | null> {
  if (week < PODIUM_CUP_START) return null
  if (difficulty !== SOLO_CUP_DIFFICULTY) throw new Error('Invalid solo podium category.')
  const configuration = await resolveCupConfiguration(config, week)
  const cup = configuration.snapshot
  if (now < cup.endsAt + PODIUM_SETTLEMENT_GRACE_MS) throw new HttpError(409, 'Weekly standings are being finalized. Try again shortly.')
  const board = weeklyBoardPartition(week, difficulty)
  const id = playerRecord(board, userId)
  const records = cosmosContainer(config, 'records')
  const result = await readOptional(() => records.item(id, board).read<{ id: string; kind: string; leaderboardId: string; timeMs: number; car?: string }>())
  if (!result) return null
  if (result.id !== id || !['casual-cup-best', WITHDRAWN_CUP_RANK].includes(result.kind) ||
      result.leaderboardId !== board || !Number.isSafeInteger(result.timeMs) || result.timeMs < 1) throw new Error('Invalid Cup result.')
  if (result.car !== cup.car) return null
  const count = async (faster: boolean) => {
    const response = await withCosmosRetry(() => records.items.query<number>({
      query: 'SELECT VALUE COUNT(1) FROM c WHERE (c.kind = @live OR c.kind = @withdrawn) AND c.car = @car' +
        (faster ? ' AND c.timeMs < @time' : ''),
      parameters: [{ name: '@live', value: 'casual-cup-best' }, { name: '@withdrawn', value: WITHDRAWN_CUP_RANK },
        { name: '@car', value: cup.car }, ...(faster ? [{ name: '@time', value: result.timeMs }] : [])],
    }, { partitionKey: board }).fetchAll())
    const total = response.resources[0]
    if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0) throw new Error('Invalid Cup count.')
    return total
  }
  const [entrants, faster] = await Promise.all([count(false), count(true)])
  const rank = faster + 1
  const reward = placementRewardForCup(cup, rank, entrants)
  await changeProgress(config, userId, current => {
    const award = configuration.source === 'published' ? { ...reward.award, cupRevision: configuration.revision } : reward.award
    const next = grantRacerCard(current, award)
    const podium = reward.podiumOutfitId ? grantCollectibleOutfit(next, reward.podiumOutfitId) : next
    return reward.skinId ? skinGrants[reward.skinId](podium) : podium
  })
  return reward.podiumOutfitId ?? reward.cardOutfitId
}

export async function reconcilePodiumCandidates(config: ApiConfig, userId: string, now: number): Promise<number> {
  const players = cosmosContainer(config, 'players')
  const closedBefore = Math.floor((now - PODIUM_SETTLEMENT_GRACE_MS) / 86_400_000) - 7
  await discoverFirstPodiumCandidate(config, userId, closedBefore, players)
  const pending = await withCosmosRetry(() => players.items.query<Candidate>({
    query: 'SELECT TOP 25 * FROM c WHERE c.kind = @kind AND c.status = @status AND c.week <= @closed ORDER BY c.week ASC',
    parameters: [{ name: '@kind', value: 'cup-podium-candidate' }, { name: '@status', value: 'pending' }, { name: '@closed', value: closedBefore }],
  }, { partitionKey: userId, maxItemCount: 25 }).fetchAll())
  let recovered = 0
  for (const row of pending.resources) {
    if (row.userId !== userId || row.kind !== 'cup-podium-candidate' || row.status !== 'pending' || !row._etag ||
      !isWeeklyCupId(row.week) || row.week < PODIUM_CUP_START || row.difficulty !== SOLO_CUP_DIFFICULTY ||
      row.id !== candidateId(row.week, row.difficulty)) throw new Error('Invalid podium candidate.')
    const reward = await settlePodium(config, userId, row.week, row.difficulty, now)
    if (reward) recovered++
    const { _etag, ...document } = row
    try { await players.item(row.id, userId).replace({ ...document, status: 'settled' }, { accessCondition: { type: 'IfMatch', condition: _etag } }) }
    catch (error) { if (!isPreconditionFailedError(error)) throw error }
  }
  return recovered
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
