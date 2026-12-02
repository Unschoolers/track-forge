import type { CarId, DifficultyId } from '../model.js'
import { isCarId } from '../carId.js'

/** Fixed, versioned public categories. Bump the version when the courses or race rules change. */
export const CUP_BOARDS = {
  'classic-v1': ['official-harbor-grid', 'official-canyon-run', 'official-playroom-clover', 'official-greenway'],
  'curated-v1': ['official-playroom-clover', 'official-harbor-grid', 'official-rally-finale'],
} as const
export type CupBoard = keyof typeof CUP_BOARDS
export const CUP_DIFFICULTIES = ['easy', 'normal', 'hard'] as const
export const CUP_POINTS = [10, 6, 4, 2] as const
const MAX_ROUND_MS = 3_600_000
export function isCupBoard(value: unknown): value is CupBoard {
  return typeof value === 'string' && Object.hasOwn(CUP_BOARDS, value)
}
export function isCupDifficulty(value: unknown): value is DifficultyId {
  return CUP_DIFFICULTIES.some(difficulty => difficulty === value)
}
export function cupBoardFor(trackIds: readonly string[]): CupBoard | undefined {
  return (Object.keys(CUP_BOARDS) as CupBoard[]).find(board =>
    CUP_BOARDS[board].length === trackIds.length && CUP_BOARDS[board].every((id, i) => trackIds[i] === id))
}
export interface CupRoundScore { readonly points: number; readonly timeMs: number }
export interface CupSubmission {
  readonly board: CupBoard
  readonly difficulty: DifficultyId
  readonly car: CarId
  readonly rounds: readonly CupRoundScore[]
}
export interface CupBoardEntry {
  readonly name: string
  readonly car: CarId
  readonly points: number
  readonly timeMs: number
  readonly mine: boolean
}
export interface CupLeaderboard { readonly entries: readonly CupBoardEntry[]; readonly personalBest: CupBoardEntry | null }
function object(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null }
export function decodeCupSubmission(value: unknown): CupSubmission | undefined {
  if (!object(value) || !isCupBoard(value.board) || !isCupDifficulty(value.difficulty) || !isCarId(value.car) ||
    !Array.isArray(value.rounds) || value.rounds.length !== CUP_BOARDS[value.board].length) return undefined
  const rounds: CupRoundScore[] = []
  for (const round of value.rounds as unknown[]) {
    if (!object(round) || typeof round.points !== 'number' || !CUP_POINTS.some(p => p === round.points) ||
      typeof round.timeMs !== 'number' || !Number.isSafeInteger(round.timeMs) || round.timeMs < 1 || round.timeMs > MAX_ROUND_MS) return undefined
    rounds.push({ points: round.points, timeMs: round.timeMs })
  }
  return { board: value.board, difficulty: value.difficulty, car: value.car, rounds }
}
export function cupScore(submission: CupSubmission) {
  const points = submission.rounds.reduce((sum, round) => sum + round.points, 0)
  const timeMs = submission.rounds.reduce((sum, round) => sum + round.timeMs, 0)
  // Single numeric index: greater points always win, then lower elapsed time.
  return { points, timeMs, rankKey: (40 - points) * (4 * MAX_ROUND_MS + 1) + timeMs }
}
export function validCupName(value: unknown): value is string {
  return typeof value === 'string' && value === value.trim() && value.length > 0 && value.length <= 32 &&
    !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value)
}
function decodeEntry(value: unknown): CupBoardEntry | undefined {
  if (!object(value) || !validCupName(value.name) || !isCarId(value.car) || typeof value.points !== 'number' ||
    !Number.isInteger(value.points) || value.points < 0 || value.points > 40 || typeof value.timeMs !== 'number' ||
    !Number.isSafeInteger(value.timeMs) || value.timeMs < 1 || value.timeMs > 4 * MAX_ROUND_MS || typeof value.mine !== 'boolean') return undefined
  return { name: value.name, car: value.car, points: value.points, timeMs: value.timeMs, mine: value.mine }
}
export function decodeCupLeaderboard(value: unknown): CupLeaderboard | undefined {
  if (!object(value) || !Array.isArray(value.entries) || value.entries.length > 25) return undefined
  const entries: CupBoardEntry[] = []
  for (const raw of value.entries as unknown[]) {
    const entry = decodeEntry(raw)
    if (!entry) return undefined
    entries.push(entry)
  }
  const personalBest = value.personalBest === null ? null : decodeEntry(value.personalBest)
  if (personalBest === undefined || (personalBest && !personalBest.mine)) return undefined
  return { entries, personalBest }
}
