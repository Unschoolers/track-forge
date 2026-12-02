import { isCarId, type CarId } from '../carId.js'
import { featuredPaintCar } from '../progression/carPaint.js'
import { periodIds } from '../progression/quests.js'

/** Fixed, versioned public categories. Bump the version when the courses or race rules change. */
export const CUP_BOARDS = {
  'classic-v1': ['official-harbor-grid', 'official-canyon-run', 'official-playroom-clover', 'official-greenway'],
  'curated-v1': ['official-playroom-clover', 'official-harbor-grid', 'official-rally-finale'],
} as const
export type FixedCupBoard = keyof typeof CUP_BOARDS
export type CupBoard = FixedCupBoard | 'weekly-v1'
export const WEEKLY_CUP_START = Date.UTC(2026, 10, 30) / 86_400_000
const DAY_MS = 86_400_000
const WEEKLY_TRACKS = [...CUP_BOARDS['classic-v1'], 'official-rally-finale'] as const

export function isWeeklyCupId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= WEEKLY_CUP_START &&
    value <= 2_000_000 && (value - WEEKLY_CUP_START) % 7 === 0
}
export function weeklyCupId(now: number): number { return periodIds(now).weekly }
export function weeklyCup(week: number) {
  if (!isWeeklyCupId(week)) throw new Error('Invalid Weekly Cup week.')
  const index = ((week - WEEKLY_CUP_START) / 7) % WEEKLY_TRACKS.length
  const trackIds = Array.from({ length: 3 }, (_, offset) => WEEKLY_TRACKS[(index + offset) % WEEKLY_TRACKS.length]!)
  const car = featuredPaintCar(week)
  return { week, trackIds, car, reward: car + ':world-cup-racer', startsAt: week * DAY_MS, endsAt: (week + 7) * DAY_MS }
}
export function matchesWeeklyCup(week: number, ids: readonly string[]): boolean {
  if (!isWeeklyCupId(week)) return false
  const lineup = weeklyCup(week).trackIds
  return ids.length === lineup.length && lineup.every((id, index) => ids[index] === id)
}
export const CUP_DIFFICULTIES = ['easy', 'normal', 'hard'] as const
type CupDifficulty = typeof CUP_DIFFICULTIES[number]
export const CUP_POINTS = [10, 6, 4, 2] as const
export const CUP_RANKING = 'time-v1' as const
const MAX_ROUND_MS = 3_600_000
export function isCupBoard(value: unknown): value is CupBoard {
  return value === 'weekly-v1' || (typeof value === 'string' && Object.hasOwn(CUP_BOARDS, value))
}
export function isCupDifficulty(value: unknown): value is CupDifficulty {
  return CUP_DIFFICULTIES.some(difficulty => difficulty === value)
}
export function cupBoardFor(trackIds: readonly string[]): FixedCupBoard | undefined {
  return (Object.keys(CUP_BOARDS) as FixedCupBoard[]).find(board =>
    CUP_BOARDS[board].length === trackIds.length && CUP_BOARDS[board].every((id, i) => trackIds[i] === id))
}
export interface CupRoundScore { readonly points: number; readonly timeMs: number }
export interface CupSubmission {
  readonly board: CupBoard
  readonly week?: number
  readonly difficulty: CupDifficulty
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
export interface CupLeaderboard { readonly entries: readonly CupBoardEntry[]; readonly personalBest: CupBoardEntry | null; readonly weeklyReward?: string; readonly ranking?: typeof CUP_RANKING }
function object(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null }
export function decodeCupSubmission(value: unknown): CupSubmission | undefined {
  if (!object(value) || !isCupBoard(value.board) || !isCupDifficulty(value.difficulty) || !isCarId(value.car) ||
    !Array.isArray(value.rounds)) return undefined
  const week = value.week
  if (value.board === 'weekly-v1') {
    if (!isWeeklyCupId(week) || value.rounds.length !== weeklyCup(week).trackIds.length) return undefined
  } else if (week !== undefined || value.rounds.length !== CUP_BOARDS[value.board].length) return undefined
  const rounds: CupRoundScore[] = []
  for (const round of value.rounds as unknown[]) {
    if (!object(round) || typeof round.points !== 'number' || !CUP_POINTS.some(p => p === round.points) ||
      typeof round.timeMs !== 'number' || !Number.isSafeInteger(round.timeMs) || round.timeMs < 1 || round.timeMs > MAX_ROUND_MS) return undefined
    rounds.push({ points: round.points, timeMs: round.timeMs })
  }
  return { board: value.board, difficulty: value.difficulty, car: value.car, rounds, ...(isWeeklyCupId(week) ? { week } : {}) }
}
/** Display score only: rank and personal-best replacement use exact elapsed milliseconds. */
export function cupPerformanceScore(timeMs: number): number {
  if (!Number.isSafeInteger(timeMs) || timeMs <= 0) throw new Error('Invalid Cup elapsed time.')
  return Math.floor(1_000_000_000 / timeMs)
}
export function cupScore(submission: CupSubmission) {
  const points = submission.rounds.reduce((sum, round) => sum + round.points, 0)
  const timeMs = submission.rounds.reduce((sum, round) => sum + round.timeMs, 0)
  // Keep the historic key for rollback compatibility; never use it for the new ranking.
  return { points, timeMs, rankKey: (40 - points) * (4 * MAX_ROUND_MS + 1) + timeMs }
}
export function validCupName(value: unknown): value is string {
  return typeof value === 'string' && value === value.trim() && value.length > 0 && value.length <= 32 &&
    !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value)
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
  if (value.weeklyReward !== undefined && (typeof value.weeklyReward !== 'string' || !/^(blue|red|green|yellow):world-cup-racer$/.test(value.weeklyReward))) return undefined
  if (value.ranking !== undefined && value.ranking !== CUP_RANKING) return undefined
  return { entries, personalBest, ...(typeof value.weeklyReward === 'string' ? { weeklyReward: value.weeklyReward } : {}),
    ...(value.ranking === CUP_RANKING ? { ranking: CUP_RANKING } : {}) }
}
