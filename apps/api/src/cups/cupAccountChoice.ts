import { CUP_DIFFICULTIES, isWeeklyCupId, SOLO_CUP_DIFFICULTY, SOLO_WEEKLY_BOARD, type CupBoard } from '../../../../src/domain/race/cupLeaderboard.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { readCurrentPartitionItem, requirePartitionSession } from '../infrastructure/partitionSessionFence.js'
import { candidateId, cupBoardPartition, orderedCupAttemptId, participantId, playerRecord, type CupDifficulty } from './cupBoardIdentity.js'
import { activeCupWeek } from './cupEffectiveSchedule.js'
import { cupOwnerInventoryId } from './cupOwnerInventory.js'
import { cupPartitionId, usesCupPartition } from './cupStorageLocation.js'
import { isRetiredCupScore } from './cupScoreRecordKinds.js'

type Entry = { id: string; kind: string; userId?: string; week?: number; leaderboardId?: string }

function checkedEntry(row: Entry | undefined, id: string, owner: string, kind: string): boolean {
  if (!row) return false
  if (row.id !== id || row.userId !== owner || row.kind !== kind) throw new Error('Invalid Cup participation evidence.')
  return true
}

async function partitionedParticipation(config: ApiConfig, owner: string, week: number): Promise<boolean> {
  const inventory = cupOwnerInventoryId(week)
  const row = await readEntry(() => readCurrentPartitionItem<Entry>(cosmosContainer(config, 'players'), 'userId', owner, inventory))
  if (row && row.week !== week) throw new Error('Invalid Cup inventory week.')
  if (checkedEntry(row, inventory, owner, 'cup-owner-inventory')) return true
  const id = participantId({ userId: owner, week })
  const resource = await readEntry(() => readCurrentPartitionItem<Entry>(cosmosContainer(config, 'cups'), 'cupId', cupPartitionId(week), id))
  if (resource?.id === id && resource.kind === 'official-cup-erasure') return true
  return checkedEntry(resource, id, owner, 'official-cup-attempt')
}

async function legacyOfficialParticipation(config: ApiConfig, owner: string, week: number): Promise<boolean> {
  const players = cosmosContainer(config, 'players')
  const token = await requirePartitionSession(players, 'userId', owner)
  const attempt = orderedCupAttemptId(week)
  if (checkedEntry(await readEntry(() => players.item(attempt, owner).read<Entry>({ sessionToken: token })),
    attempt, owner, 'official-cup-attempt')) return true
  const candidate = candidateId(week, SOLO_CUP_DIFFICULTY)
  const row = await readEntry(() => players.item(candidate, owner).read<Entry>({ sessionToken: token }))
  if (row && row.week !== week) throw new Error('Invalid Cup candidate week.')
  return checkedEntry(row, candidate, owner, 'cup-podium-candidate')
}

async function readEntry(read: () => Promise<{ resource?: Entry }>): Promise<Entry | undefined> {
  try { return (await withCosmosRetry(read)).resource }
  catch (error) { if (isNotFoundError(error)) return undefined; throw error }
}

async function publishedParticipation(config: ApiConfig, owner: string, week: number, board: CupBoard, difficulty: CupDifficulty) {
  const leaderboardId = cupBoardPartition(board, difficulty, week)
  const id = playerRecord(leaderboardId, owner)
  const row = await readEntry(() => readCurrentPartitionItem<Entry>(cosmosContainer(config, 'records'), 'leaderboardId', leaderboardId, id))
  if (!row) return false
  if (row.id !== id || row.leaderboardId !== leaderboardId || (row.userId !== undefined && row.userId !== owner) ||
      (row.kind !== 'casual-cup-best' && !isRetiredCupScore(row))) throw new Error('Invalid Cup score participation evidence.')
  return true
}

/** This runs after the binding is fenced against new admissions from the old
 * owner. The point reads cover entries made before binding participation was tracked. */
export async function displacedCupParticipation(config: ApiConfig, owner: string, now: number, lastWeek?: number): Promise<number | undefined> {
  const week = await activeCupWeek(config, now)
  if (!isWeeklyCupId(week) || (lastWeek !== undefined && lastWeek >= week)) return undefined
  if (usesCupPartition(week)) return await partitionedParticipation(config, owner, week) ? week : undefined
  if (await legacyOfficialParticipation(config, owner, week)) return week
  const published = await Promise.all([
    publishedParticipation(config, owner, week, SOLO_WEEKLY_BOARD, SOLO_CUP_DIFFICULTY),
    ...CUP_DIFFICULTIES.map(difficulty => publishedParticipation(config, owner, week, 'weekly-v1', difficulty)),
  ])
  return published.some(Boolean) ? week : undefined
}

