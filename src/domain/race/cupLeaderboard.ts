import { type ScoredCup, isScoredCup, cupScoreCeiling, LINEUP_CUP_SCORING } from './mixedCup.js'
import { matchesCupDisplayTime } from './cupTiming.js'
import { MAX_CUP_ROUNDS } from './cupLineup.js'
import { isCarId, type CarId } from '../carId.js'
import { isWeeklyCupId, weeklyCalendar, WEEKLY_CUP_START } from './weeklyEvents.js'
export { isWeeklyCupId, WEEKLY_CUP_START } from './weeklyEvents.js'
import { periodIds } from '../progression/quests.js'
import { podiumOutfit } from '../progression/outfits.js'
import { decodeProfileAvatar, type ProfileAvatar } from '../progression/profileAvatarIdentity.js'
import { decodeCupPlayerTuning, type PlayerTuning } from './replayContract.js'

/** Fixed, versioned public categories. Bump the version when the courses or race rules change. */
const LEGACY_FIXED_CUP_BOARDS = {
  'classic-v1': ['official-harbor-grid', 'official-canyon-run', 'official-playroom-clover', 'official-greenway'],
  'curated-v1': ['official-playroom-clover', 'official-harbor-grid', 'official-rally-finale'],
} as const
const SOLO_FIXED_CUP_BOARDS = {
  'classic-v2': LEGACY_FIXED_CUP_BOARDS['classic-v1'],
  'curated-v2': LEGACY_FIXED_CUP_BOARDS['curated-v1'],
} as const
export const CUP_BOARDS = { ...LEGACY_FIXED_CUP_BOARDS, ...SOLO_FIXED_CUP_BOARDS }
export type FixedCupBoard = keyof typeof CUP_BOARDS
export type SoloFixedCupBoard = keyof typeof SOLO_FIXED_CUP_BOARDS
export type CupBoard = FixedCupBoard | 'weekly-v1' | 'weekly-v2'
export const SOLO_WEEKLY_BOARD = 'weekly-v2' as const
/** Compatibility transport slot; solo competition never exposes difficulty as a choice. */
export const SOLO_CUP_DIFFICULTY = 'normal' as const
export function isWeeklyCupBoard(board: CupBoard): board is 'weekly-v1' | 'weekly-v2' { return board === 'weekly-v1' || board === SOLO_WEEKLY_BOARD }
export const PODIUM_CUP_START = WEEKLY_CUP_START
const DAY_MS = 86_400_000
export const PODIUM_SETTLEMENT_GRACE_MS = 5 * 60_000
const WEEKLY_TRACKS = [...new Set([...CUP_BOARDS['classic-v1'], ...CUP_BOARDS['curated-v1']])]

export function weeklyCupId(now: number): number { return periodIds(now).weekly }
/** Resolve a week against an explicit calendar; the bundled catalog is the legacy default. */
export function resolveWeeklyCupFromCalendar(week: number, calendar: typeof weeklyCalendar) {
  if (!isWeeklyCupId(week)) throw new Error('Invalid Weekly Cup week.')
  const index = ((week - WEEKLY_CUP_START) / 7) % WEEKLY_TRACKS.length
  const event = calendar.eventAt(week)
  const trackIds: string[] = event ? [...event.trackIds]
    : [...WEEKLY_TRACKS.slice(index), ...WEEKLY_TRACKS.slice(0, index)].slice(0, 3)
  const car = calendar.featuredCar(week)
  return { week, trackIds, car, special: event?.kind === 'special' ? event.id : null,
    title: event?.title ?? 'Weekly World Cup', extraReward: event?.extraReward,
    ...(event?.roundSettings ? { roundSettings: event.roundSettings } : {}),
    reward: `${car}:world-cup-racer`, podiumReward: podiumOutfit(car), startsAt: week * DAY_MS, endsAt: (week + 7) * DAY_MS }
}
export function weeklyCup(week: number) { return resolveWeeklyCupFromCalendar(week, weeklyCalendar) }

/** Keep the calendar car, but never inherit a special event's tracks, rules or prizes. */
export function defaultWeeklyCup(week: number) {
  return resolveWeeklyCupFromCalendar(week, { featuredCar: weeklyCalendar.featuredCar, eventAt: () => undefined })
}

export type WeeklyCupSnapshot = ReturnType<typeof weeklyCup>
export type ResolveWeeklyCup = (week: number) => WeeklyCupSnapshot

export function matchesWeeklyCup(week: number, ids: readonly string[], resolve: ResolveWeeklyCup = weeklyCup): boolean {
  if (!isWeeklyCupId(week)) return false
  const lineup = resolve(week).trackIds
  return ids.length === lineup.length && lineup.every((id, index) => ids[index] === id)
}
export const CUP_DIFFICULTIES = ['easy', 'normal', 'hard'] as const
type CupDifficulty = typeof CUP_DIFFICULTIES[number]
export const CUP_POINTS = [10, 6, 4, 2] as const
export const CUP_RANKING = 'time-v1' as const
export type CupRanking = typeof CUP_RANKING | ScoredCup
export function isCupRanking(value: unknown): value is CupRanking {
  return value === CUP_RANKING || isScoredCup(value)
}
export const MAX_ROUND_MS = 3_600_000
const SCORE_SCALE_MS = 1_000_000_000
const SCORE_SCALE_MICROS = 1_000_000_000_000
export function isCupBoard(value: unknown): value is CupBoard {
  return value === 'weekly-v1' || value === SOLO_WEEKLY_BOARD || (typeof value === 'string' && Object.hasOwn(CUP_BOARDS, value))
}
export function isSoloFixedCupBoard(value: unknown): value is SoloFixedCupBoard {
  return typeof value === 'string' && Object.hasOwn(SOLO_FIXED_CUP_BOARDS, value)
}
export function isCupDifficulty(value: unknown): value is CupDifficulty {
  return CUP_DIFFICULTIES.some(difficulty => difficulty === value)
}
function matchesFixedCupLineup(board: FixedCupBoard, trackIds: readonly string[]): boolean {
  const lineup = CUP_BOARDS[board]
  return lineup.length === trackIds.length && lineup.every((id, index) => trackIds[index] === id)
}
export function cupBoardFor(trackIds: readonly string[]): keyof typeof LEGACY_FIXED_CUP_BOARDS | undefined {
  return (['classic-v1', 'curated-v1'] as const).find(board => matchesFixedCupLineup(board, trackIds))
}
export function soloFixedCupBoardFor(trackIds: readonly string[]): SoloFixedCupBoard | undefined {
  return (['classic-v2', 'curated-v2'] as const).find(board => matchesFixedCupLineup(board, trackIds))
}
export interface CupRoundScore { readonly points: number; readonly timeMs: number }
export interface CupSubmission {
  readonly board: CupBoard
  readonly week?: number
  readonly difficulty: CupDifficulty
  readonly car: CarId
  readonly rounds: readonly CupRoundScore[]
}
export type CupRacerAvatar = ProfileAvatar
export interface CupBoardEntry {
  readonly name: string
  readonly car: CarId
  readonly points: number
  readonly timeMs: number
  readonly timeMicros?: number
  readonly mixedPoints?: number
  readonly mine: boolean
  readonly moderation?: CupEntryModeration
  readonly avatar?: CupRacerAvatar
  readonly playerTuning?: PlayerTuning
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
  readonly ranking?: CupRanking
}
export interface CupRankResponse { readonly ranking: CupRanking; readonly rank: number | null }
export function decodeCupRankResponse(value: unknown): CupRankResponse | undefined {
  if (!object(value) || !isCupRanking(value.ranking) ||
      !(value.rank === null || (typeof value.rank === 'number' && Number.isSafeInteger(value.rank) && value.rank >= 1))) return undefined
  return { ranking: value.ranking, rank: value.rank }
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
      !boundedInteger(value.timeMs, 1, MAX_ROUND_MS) || (solo && value.points !== CUP_POINTS[0])) return undefined
  return { points: value.points, timeMs: value.timeMs }
}

function decodeSubmissionRounds(values: readonly unknown[], solo: boolean): CupRoundScore[] | undefined {
  const rounds: CupRoundScore[] = []
  for (const round of values) {
    const decoded = decodeCupRound(round, solo)
    if (!decoded) return undefined
    rounds.push(decoded)
  }
  return rounds
}

function validSubmissionLineup(board: CupBoard, week: unknown, count: number, car: CarId, resolve: ResolveWeeklyCup): boolean {
  if (!isWeeklyCupBoard(board)) return week === undefined && count === CUP_BOARDS[board].length
  if (!isWeeklyCupId(week)) return false
  const event = resolve(week)
  return count === event.trackIds.length && (board !== SOLO_WEEKLY_BOARD || car === event.car)
}

function usesSoloRules(board: CupBoard): boolean {
  return board === SOLO_WEEKLY_BOARD || isSoloFixedCupBoard(board)
}

export function decodeCupSubmission(value: unknown, resolve: ResolveWeeklyCup = weeklyCup): CupSubmission | undefined {
  if (!object(value) || !isCupBoard(value.board) || !isCupDifficulty(value.difficulty) || !isCarId(value.car) ||
    !Array.isArray(value.rounds)) return undefined
  const { board, week, car, difficulty } = value
  const solo = usesSoloRules(board)
  if (solo && difficulty !== SOLO_CUP_DIFFICULTY) return undefined
  if (!validSubmissionLineup(board, week, value.rounds.length, car, resolve)) return undefined
  const rounds = decodeSubmissionRounds(value.rounds, solo)
  if (!rounds) return undefined
  return { board, difficulty, car, rounds, ...(isWeeklyCupId(week) ? { week } : {}) }
}
/** Rank and bests use elapsed time directly. The score is only for display. */
export function cupPerformanceScore(timeMs: number, timeMicros?: number): number {
  if (timeMicros !== undefined) {
    if (!matchesCupDisplayTime(timeMicros, timeMs)) throw new Error('Invalid Cup elapsed time.')
    return Math.floor(SCORE_SCALE_MICROS / timeMicros)
  }
  if (!Number.isSafeInteger(timeMs) || timeMs <= 0) throw new Error('Invalid Cup elapsed time.')
  return Math.floor(SCORE_SCALE_MS / timeMs)
}
export function cupScore(submission: CupSubmission) {
  const points = submission.rounds.reduce((sum, round) => sum + round.points, 0)
  const timeMs = submission.rounds.reduce((sum, round) => sum + round.timeMs, 0)
  // Keep the historic key for rollback compatibility; never use it for the new ranking.
  const rankRounds = Math.max(4, submission.rounds.length)
  return { points, timeMs, rankKey: (rankRounds * 10 - points) * (rankRounds * MAX_ROUND_MS + 1) + timeMs }
}
export function validCupName(value: unknown): value is string {
  return typeof value === 'string' && value === value.trim() && value.length > 0 && value.length <= 32 &&
    !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value)
}
function isDigest(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}

function decodeEntryModeration(target: unknown, mine: boolean): CupEntryModeration | undefined {
  return !mine && object(target) && isDigest(target.entryId) && isDigest(target.revision)
    ? { entryId: target.entryId, revision: target.revision } : undefined
}

function decodeEntryIdentity(value: Record<string, unknown>) {
  const { name, car, points, timeMs, mine } = value
  if (!validCupName(name) || !isCarId(car) || !boundedInteger(points, 0, MAX_CUP_ROUNDS * CUP_POINTS[0]) ||
      !boundedInteger(timeMs, 1, MAX_CUP_ROUNDS * MAX_ROUND_MS) || typeof mine !== 'boolean') return undefined
  const { timeMicros } = value
  if (timeMicros !== undefined && !matchesCupDisplayTime(timeMicros, timeMs)) return undefined
  return { name, car, points, timeMs, mine, ...(timeMicros === undefined ? {} : { timeMicros }) }
}

function decodeEntry(value: unknown): CupBoardEntry | undefined {
  if (!object(value)) return undefined
  const identity = decodeEntryIdentity(value)
  if (!identity) return undefined
  const { mixedPoints } = value
  if (mixedPoints !== undefined && !boundedInteger(mixedPoints, 0, cupScoreCeiling(LINEUP_CUP_SCORING))) return undefined
  const moderation = decodeEntryModeration(value.moderation, identity.mine)
  const avatar = decodeProfileAvatar(value.avatar)
  const playerTuning = decodeCupPlayerTuning(value.playerTuning)
  if (value.playerTuning !== undefined && !playerTuning) return undefined
  return { ...(moderation ? { moderation } : {}), ...(avatar ? { avatar } : {}), ...(playerTuning ? { playerTuning } : {}),
    ...(mixedPoints === undefined ? {} : { mixedPoints }), ...identity }
}
function validLeaderboardMetrics(entries: readonly CupBoardEntry[], ranking: unknown) {
  const exact = entries[0]?.timeMicros !== undefined
  if (exact && ranking !== CUP_RANKING) return false
  if (entries.some(entry => (entry.timeMicros !== undefined) !== exact)) return false
  return entries.every(entry => isScoredCup(ranking)
    ? entry.mixedPoints !== undefined && entry.timeMs === cupScoreCeiling(ranking) + 1 - entry.mixedPoints
    : entry.mixedPoints === undefined)
}
const LEADERBOARD_PAGE_SIZE = 25
function decodeLeaderboardEntries(value: unknown): CupBoardEntry[] | undefined {
  if (!Array.isArray(value) || value.length > LEADERBOARD_PAGE_SIZE) return undefined
  const entries: CupBoardEntry[] = []
  for (const raw of value) {
    const entry = decodeEntry(raw)
    if (!entry) return undefined
    entries.push(entry)
  }
  return entries
}

function decodePersonalBest(value: unknown): CupBoardEntry | null | undefined {
  if (value === null) return null
  const personalBest = decodeEntry(value)
  return personalBest?.mine ? personalBest : undefined
}

function decodeLeaderboardMetadata(value: Record<string, unknown>): Pick<CupLeaderboard, 'weeklyReward' | 'ranking'> | undefined {
  const { weeklyReward, ranking } = value
  if (weeklyReward !== undefined && (typeof weeklyReward !== 'string' ||
      !/^(blue|red|green|yellow):(world-cup-racer|podium-racer|s1-(common|rare|super-rare|legendary))$/.test(weeklyReward))) return undefined
  if (ranking !== undefined && !isCupRanking(ranking)) return undefined
  return { ...(weeklyReward === undefined ? {} : { weeklyReward }), ...(ranking === undefined ? {} : { ranking }) }
}

export function decodeCupLeaderboard(value: unknown): CupLeaderboard | undefined {
  if (!object(value)) return undefined
  const entries = decodeLeaderboardEntries(value.entries)
  if (!entries) return undefined
  const personalBest = decodePersonalBest(value.personalBest)
  if (personalBest === undefined) return undefined
  const metadata = decodeLeaderboardMetadata(value)
  if (!metadata) return undefined
  const standings = decodeStandings(value.totalPlayers, value.personalRank, value.neighbors, entries.length, personalBest)
  if (!standings.valid) return undefined
  const rows = [...entries, ...(standings.value?.neighbors ?? []), ...(personalBest ? [personalBest] : [])]
  if (!validLeaderboardMetrics(rows, metadata.ranking)) return undefined
  return { entries, personalBest, ...standings.value, ...metadata }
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
