import { SOLO_WEEKLY_BOARD, SOLO_CUP_DIFFICULTY, type CupSubmission } from '../../../../src/domain/race/cupLeaderboard.js'
import { digest } from '../tracks/trackBackup.js'

export type CupDifficulty = CupSubmission['difficulty']
export const candidateId = (week: number, difficulty: CupDifficulty) => `cup-podium:${week}:${difficulty}`
export const weeklyBoardPartition = (week: number, difficulty: CupDifficulty) => digest(JSON.stringify(['casual-cup', SOLO_WEEKLY_BOARD, difficulty, week]))
export const playerRecord = (board: string, owner: string) => digest(JSON.stringify(['casual-cup-best', board, owner]))

export interface ScoreAddress {
  readonly id: string
  readonly leaderboardId: string
}

export function verifiedCupScoreAddress(userId: string, week: number): ScoreAddress {
  const leaderboardId = weeklyBoardPartition(week, SOLO_CUP_DIFFICULTY)
  return { leaderboardId, id: playerRecord(leaderboardId, userId) }
}
