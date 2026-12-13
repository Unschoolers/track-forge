import { decodeRecordedTuning, type PlayerTuning } from './playerTuningSnapshot.js'
import { isCarId, type CarId } from '../carId.js'
import { weeklyCalendar, WEEKLY_CUP_START } from './weeklyEvents.js'
export { WEEKLY_CUP_START } from './weeklyEvents.js'
import { periodIds } from '../progression/quests.js'
import { podiumOutfit } from '../progression/outfits.js'
import { RACER_CARD_RARITIES, type RacerCardRarity } from '../progression/seasonalFeature.js'

/** Fixed, versioned public categories. Bump the version when the courses or race rules change. */
export const CUP_BOARDS = {
  'classic-v1': ['official-harbor-grid', 'official-canyon-run', 'official-playroom-clover', 'official-greenway'],
  'curated-v1': ['official-playroom-clover', 'official-harbor-grid', 'official-rally-finale'],
} as const
export type FixedCupBoard = keyof typeof CUP_BOARDS
export type CupBoard = FixedCupBoard | 'weekly-v1' | 'weekly-v2'
export const SOLO_WEEKLY_BOARD = 'weekly-v2' as const
/** Compatibility transport slot; solo competition never exposes difficulty as a choice. */
export const SOLO_CUP_DIFFICULTY = 'normal' as const
export function isWeeklyCupBoard(board: CupBoard): board is 'weekly-v1' | 'weekly-v2' { return board === 'weekly-v1' || board === SOLO_WEEKLY_BOARD }
export const PODIUM_CUP_START = WEEKLY_CUP_START
const DAY_MS = 86_400_000
export const PODIUM_SETTLEMENT_GRACE_MS = 5 * 60_000
const WEEKLY_TRACKS = [...CUP_BOARDS['classic-v1'], 'official-rally-finale'] as const

export function isWeeklyCupId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= WEEKLY_CUP_START &&
    value <= 2_000_000 && (value - WEEKLY_CUP_START) % 7 === 0
}
export function weeklyCupId(now: number): number { return periodIds(now).weekly }
export function weeklyCup(week: number) {
  if (!isWeeklyCupId(week)) throw new Error('Invalid Weekly Cup week.')
  const index = ((week - WEEKLY_CUP_START) / 7) % WEEKLY_TRACKS.length
  const event = weeklyCalendar.eventAt(week)
  const trackIds: string[] = event ? [...event.trackIds]
    : [...WEEKLY_TRACKS.slice(index), ...WEEKLY_TRACKS.slice(0, index)].slice(0, 3)
  const car = weeklyCalendar.featuredCar(week)
  return { week, trackIds, car, special: event?.kind === 'special' ? event.id : null,
    title: event?.title ?? 'Weekly World Cup', extraReward: event?.extraReward,
    reward: car + ':world-cup-racer', podiumReward: podiumOutfit(car), startsAt: week * DAY_MS, endsAt: (week + 7) * DAY_MS }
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
  return value === 'weekly-v1' || value === SOLO_WEEKLY_BOARD || (typeof value === 'string' && Object.hasOwn(CUP_BOARDS, value))
}
export function isCupDifficulty(value: unknown): value is CupDifficulty {
  return CUP_DIFFICULTIES.some(difficulty => difficulty === value)
}
export function cupBoardFor(trackIds: readonly string[]): FixedCupBoard | undefined {
  return (Object.keys(CUP_BOARDS) as FixedCupBoard[]).find(board =>
    CUP_BOARDS[board].length === trackIds.length && CUP_BOARDS[board].every((id, i) => trackIds[i] === id))
}
export interface CupRoundScore { readonly points: number; readonly timeMs: number; readonly tuning?: PlayerTuning | null }
export interface CupSubmission {
  readonly board: CupBoard
  readonly week?: number
  readonly difficulty: CupDifficulty
  readonly car: CarId
  readonly rounds: readonly CupRoundScore[]
}
export interface CupRacerAvatar { readonly car: CarId; readonly rarity: RacerCardRarity }
export interface CupBoardEntry {
  readonly name: string
  readonly car: CarId
  readonly points: number
  readonly timeMs: number
  readonly mine: boolean
  readonly moderation?: CupEntryModeration
  readonly avatar?: CupRacerAvatar
  readonly rounds?: readonly CupRoundScore[]
}
export interface CupEntryModeration { readonly entryId: string; readonly revision: string }
export interface RankedCupEntry extends CupBoardEntry { readonly rank: number }
export interface CupLeaderboard {
  readonly entries: readonly CupBoardEntry[]
  readonly personalBest: CupBoardEntry | null
  readonly personalRank?: number | null
  readonly totalPlayers?: number
  readonly neighbors?: readonly RankedCupEntry[]
  readonly weeklyReward?: string
  readonly ranking?: typeof CUP_RANKING
}
export interface CupRankResponse { readonly ranking: typeof CUP_RANKING; readonly rank: number | null }
export function decodeCupRankResponse(value: unknown): CupRankResponse | undefined {
  if (!object(value) || value.ranking !== CUP_RANKING ||
      !(value.rank === null || (typeof value.rank === 'number' && Number.isSafeInteger(value.rank) && value.rank >= 1))) return undefined
  return { ranking: CUP_RANKING, rank: value.rank as number | null }
}

/** Future verified weekly bonus. Strict percentile thresholds, highest tier only. */
export function weeklyCupBonusCans(rank: number, totalPlayers: number): number {
  if (!Number.isSafeInteger(rank) || !Number.isSafeInteger(totalPlayers) || rank < 1 || rank > totalPlayers)
    throw new Error('Invalid Cup placement.')
  const percentage = rank / totalPlayers * 100
  return percentage <= 1 ? 20 : percentage <= 5 ? 10 : percentage <= 25 ? 5 : 0
}
function object(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null }
function boundedInteger(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum
}

function decodeCupRound(value: unknown, solo: boolean): CupRoundScore | undefined {
  if (!object(value) || typeof value.points !== 'number' || !CUP_POINTS.some(p => p === value.points) ||
      !boundedInteger(value.timeMs, 1, MAX_ROUND_MS) || (solo && value.points !== 10)) return undefined
  const tuning = decodeRecordedTuning(value.tuning)
  if (value.tuning !== undefined && (!solo || tuning === undefined)) return undefined
  return { points: value.points, timeMs: value.timeMs, ...(tuning === undefined ? {} : { tuning }) }
}

export function decodeCupSubmission(value: unknown): CupSubmission | undefined {
  if (!object(value) || !isCupBoard(value.board) || !isCupDifficulty(value.difficulty) || !isCarId(value.car) ||
    !Array.isArray(value.rounds)) return undefined
  const week = value.week
  if (isWeeklyCupBoard(value.board)) {
    if (value.board === SOLO_WEEKLY_BOARD && value.difficulty !== SOLO_CUP_DIFFICULTY) return undefined
    if (!isWeeklyCupId(week) || value.rounds.length !== weeklyCup(week).trackIds.length) return undefined
    if (value.board === SOLO_WEEKLY_BOARD && value.car !== weeklyCup(week).car) return undefined
  } else if (week !== undefined || value.rounds.length !== CUP_BOARDS[value.board].length) return undefined
  const rounds: CupRoundScore[] = []
  for (const round of value.rounds as unknown[]) {
    const decoded = decodeCupRound(round, value.board === SOLO_WEEKLY_BOARD)
    if (!decoded) return undefined
    rounds.push(decoded)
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
function isDigest(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}

/** Small public score projection; never expose replay frames or private account data. */
export function decodePublicCupRounds(value: unknown, totalMs: number): readonly CupRoundScore[] | undefined {
  if (!Array.isArray(value) || value.length < 1 || value.length > 4) return undefined
  const rounds: CupRoundScore[] = []
  for (const raw of value) {
    const round = decodeCupRound(raw, true)
    if (!round) return undefined
    rounds.push(round)
  }
  return rounds.reduce((sum, round) => sum + round.timeMs, 0) === totalMs ? rounds : undefined
}

function decodeEntry(value: unknown): CupBoardEntry | undefined {
  if (!object(value) || !validCupName(value.name) || !isCarId(value.car) || !boundedInteger(value.points, 0, 40) || !boundedInteger(value.timeMs, 1, 4 * MAX_ROUND_MS) || typeof value.mine !== 'boolean') return undefined
  const target = value.moderation
  const moderation = !value.mine && object(target) && isDigest(target.entryId) && isDigest(target.revision)
    ? { entryId: target.entryId, revision: target.revision } : undefined
  const rawAvatar = value.avatar
  const rarity = object(rawAvatar) ? RACER_CARD_RARITIES.find(tier => tier === rawAvatar.rarity) : undefined
  const avatar = object(rawAvatar) && isCarId(rawAvatar.car) && rarity ? { car: rawAvatar.car, rarity } : undefined
  const rounds = decodePublicCupRounds(value.rounds, value.timeMs)
  return { ...(moderation ? { moderation } : {}), ...(avatar ? { avatar } : {}), ...(rounds ? { rounds } : {}), name: value.name, car: value.car, points: value.points, timeMs: value.timeMs, mine: value.mine }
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
  if (value.weeklyReward !== undefined && (typeof value.weeklyReward !== 'string' || !/^(blue|red|green|yellow):(world-cup-racer|podium-racer|s1-(common|rare|super-rare|legendary))$/.test(value.weeklyReward))) return undefined
  if (value.ranking !== undefined && value.ranking !== CUP_RANKING) return undefined
  const total = value.totalPlayers
  const rank = value.personalRank
  const nearby = value.neighbors
  const standings = decodeStandings(total, rank, nearby, entries.length, personalBest)
  if (!standings.valid) return undefined
  return { entries, personalBest, ...(standings.value ?? {}), ...(typeof value.weeklyReward === 'string' ? { weeklyReward: value.weeklyReward } : {}),
    ...(value.ranking === CUP_RANKING ? { ranking: CUP_RANKING } : {}) }
}

type DecodedStandings = Pick<CupLeaderboard, 'totalPlayers' | 'personalRank' | 'neighbors'>

function decodeStandings(total: unknown, rank: unknown, nearby: unknown, entryCount: number,
  personalBest: CupBoardEntry | null): { valid: false } | { valid: true; value?: DecodedStandings } {
  const present = total !== undefined || rank !== undefined || nearby !== undefined
  if (!present) return { valid: true }
  if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < entryCount ||
      (personalBest ? typeof rank !== 'number' || !Number.isSafeInteger(rank) || rank < 1 || rank > total : rank !== null) ||
      !Array.isArray(nearby) || nearby.length > 4 || (!personalBest && nearby.length)) return { valid: false }
  const neighbors = decodeNeighbors(nearby, total)
  return neighbors ? { valid: true, value: { totalPlayers: total, personalRank: rank as number | null, neighbors } } : { valid: false }
}

function decodeNeighbors(nearby: unknown[], total: number): RankedCupEntry[] | undefined {
  const neighbors: RankedCupEntry[] = []
  for (const raw of nearby) {
    const row = decodeEntry(raw)
    if (!row || row.mine || !object(raw) || typeof raw.rank !== 'number' ||
        !Number.isSafeInteger(raw.rank) || raw.rank < 1 || raw.rank > total) return undefined
    neighbors.push({ ...row, rank: raw.rank })
  }
  return neighbors
}
