import { cosmosContainer } from './cloudCosmos.js'
import type { ApiConfig } from './config.js'
import { HttpError } from './http.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from './cosmosErrors.js'
import { digest } from './trackBackup.js'
import { changeProgress } from './repository.js'
import { grantCollectibleOutfit } from './progress.js'
import { PODIUM_CUP_START, PODIUM_SETTLEMENT_GRACE_MS, weeklyCup, isWeeklyCupId, SOLO_WEEKLY_BOARD, SOLO_CUP_DIFFICULTY, type CupSubmission } from '../../../src/domain/race/cupLeaderboard.js'

type Difficulty = CupSubmission['difficulty']
type Candidate = { id: string; userId: string; kind: 'cup-podium-candidate'; week: number; difficulty: Difficulty; status: 'pending' | 'settled'; _etag?: string }
type Final = { id: 'cup-podium-final-v1'; leaderboardId: string; kind: 'cup-podium-final'; cutoff: number | null }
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

/** Freeze the third-place exact time, including ties. No public names or account subjects in the snapshot. */
async function finalCutoff(config: ApiConfig, week: number, difficulty: Difficulty, now: number): Promise<Final> {
  if (now < weeklyCup(week).endsAt + PODIUM_SETTLEMENT_GRACE_MS) throw new HttpError(409, 'Podium standings are being finalized. Try again shortly.')
  const leaderboardId = weeklyBoardPartition(week, difficulty)
  const records = cosmosContainer(config, 'records')
  const item = records.item('cup-podium-final-v1', leaderboardId)
  const read = () => readOptional(() => item.read<Final>())
  const validate = (row: Final) => {
    if (row.kind !== 'cup-podium-final' || row.id !== 'cup-podium-final-v1' || row.leaderboardId !== leaderboardId ||
      (row.cutoff !== null && (!Number.isSafeInteger(row.cutoff) || row.cutoff < 1))) throw new Error('Invalid finalized podium.')
    return row
  }
  const existing = await read()
  if (existing) return validate(existing)
  const top = await withCosmosRetry(() => records.items.query<{ timeMs: number }>({
    query: 'SELECT TOP 3 c.timeMs FROM c WHERE c.kind = @kind AND c.car = @car ORDER BY c.timeMs ASC',
    parameters: [{ name: '@kind', value: 'casual-cup-best' }, { name: '@car', value: weeklyCup(week).car }],
  }, { partitionKey: leaderboardId, maxItemCount: 3 }).fetchAll())
  const times = top.resources.map(row => row.timeMs)
  if (times.some(time => !Number.isSafeInteger(time) || time < 1)) throw new Error('Invalid podium time.')
  const snapshot: Final = { id: 'cup-podium-final-v1', leaderboardId, kind: 'cup-podium-final', cutoff: times.at(-1) ?? null }
  try { await withCosmosRetry(() => records.items.create(snapshot)); return snapshot }
  catch (error) { if (!isConflictError(error)) throw error }
  const winner = await read()
  if (!winner) throw new Error('Final podium not readable.')
  return validate(winner)
}

/** The public board is casual/unverified. Only a server-computed closed podium can grant this cosmetic. */
export async function settlePodium(config: ApiConfig, userId: string, week: number, difficulty: Difficulty, now: number): Promise<string | null> {
  if (week < PODIUM_CUP_START) return null
  if (difficulty !== SOLO_CUP_DIFFICULTY) throw new Error('Invalid solo podium category.')
  const final = await finalCutoff(config, week, difficulty, now)
  const id = playerRecord(final.leaderboardId, userId)
  const records = cosmosContainer(config, 'records')
  const result = await readOptional(() => records.item(id, final.leaderboardId).read<{ id: string; kind: string; leaderboardId: string; timeMs: number; car?: string }>())
  if (!result || final.cutoff === null) return null
  if (result.id !== id || result.kind !== 'casual-cup-best' || result.leaderboardId !== final.leaderboardId ||
    !Number.isSafeInteger(result.timeMs) || result.timeMs < 1) throw new Error('Invalid podium result.')
  if (result.car !== weeklyCup(week).car || result.timeMs > final.cutoff) return null
  const reward = weeklyCup(week).podiumReward
  await changeProgress(config, userId, current => grantCollectibleOutfit(current, reward))
  return reward
}

export async function reconcilePodiumCandidates(config: ApiConfig, userId: string, now: number): Promise<number> {
  const players = cosmosContainer(config, 'players')
  const closedBefore = Math.floor((now - PODIUM_SETTLEMENT_GRACE_MS) / 86_400_000) - 7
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
