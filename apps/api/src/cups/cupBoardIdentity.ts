import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { isWeeklyCupId, SOLO_WEEKLY_BOARD, SOLO_CUP_DIFFICULTY, type CupBoard, type CupSubmission } from '../../../../src/domain/race/cupLeaderboard.js'
import { digest } from '../tracks/trackBackup.js'

export type CupDifficulty = CupSubmission['difficulty']
export const candidateId = (week: number, difficulty: CupDifficulty) => `cup-podium:${week}:${difficulty}`
export const cupBoardPartition = (board: CupBoard, difficulty: CupDifficulty, week?: number) =>
  digest(JSON.stringify(['casual-cup', board, difficulty, ...(week === undefined ? [] : [week])]))
export const weeklyBoardPartition = (week: number, difficulty: CupDifficulty) => cupBoardPartition(SOLO_WEEKLY_BOARD, difficulty, week)
export const playerRecord = (board: string, owner: string) => digest(JSON.stringify(['casual-cup-best', board, owner]))

export interface ScoreAddress {
  readonly id: string
  readonly leaderboardId: string
}

export function verifiedCupScoreAddress(userId: string, week: number): ScoreAddress {
  const leaderboardId = weeklyBoardPartition(week, SOLO_CUP_DIFFICULTY)
  return { leaderboardId, id: playerRecord(leaderboardId, userId) }
}

export function orderedCupAttemptId(week: number): string {
  if (!isWeeklyCupId(week)) throw new Error('Invalid official Cup week.')
  return `official-cup-attempt:${week}`
}

export function participantId(ref: { userId: string; week: number }): string {
  if (!isPlayerId(ref.userId)) throw new Error('Invalid Cup participant.')
  return digest(JSON.stringify(['cup-participant-v1', ref.week, ref.userId]))
}
