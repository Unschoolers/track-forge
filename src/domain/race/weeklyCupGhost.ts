import type { CupRoundSettings } from './cupRoundSettings.js'
import { decodeCreatorGhostChallenge, type CreatorGhostChallenge } from '../track/creatorGhostChallenge.js'
import { isCarId, type CarId } from '../carId.js'
import { CUP_BOARDS, isSoloFixedCupBoard, isWeeklyCupId, MAX_ROUND_MS, SOLO_CUP_DIFFICULTY,
  validCupName, weeklyCup, type CupSubmission, type ResolveWeeklyCup, type SoloFixedCupBoard } from './cupLeaderboard.js'
import { DEFAULT_WEATHER } from './weather.js'

export interface WeeklyRoundGhost {
  readonly trackId: string
  readonly revision: number
  readonly replay: CreatorGhostChallenge
}
export interface WeeklyLeaderGhost {
  readonly name: string
  readonly timeMs: number
  readonly rounds: readonly WeeklyRoundGhost[]
}
// One bounded Cosmos item / response. Also leaves room for the local checkpoint.
export const MAX_WEEKLY_GHOST_JSON = 900_000
// The v2 fixed routes are bundled at revision 0 with daytime starts.
const FIXED_CUP_ROUND_SETTINGS = { laps: 1, lighting: 'day', weather: DEFAULT_WEATHER } satisfies CupRoundSettings
const MS_PER_SECOND = 1000

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function matchesRoundSettings(replay: CreatorGhostChallenge, settings: CupRoundSettings | undefined): boolean {
  if (replay.laps !== (settings?.laps ?? 1)) return false
  if (!settings) return true
  const conditions = replay.conditions
  return conditions?.difficulty === SOLO_CUP_DIFFICULTY && conditions.lighting === settings.lighting && conditions.weather === settings.weather
}

function decodeRoundReplay(value: Record<string, unknown>, trackId: string | undefined, car: CarId, timeMs?: number): WeeklyRoundGhost | undefined {
  if (!trackId || value.trackId !== trackId || typeof value.revision !== 'number' ||
      !Number.isSafeInteger(value.revision) || value.revision < 0) return undefined
  const replay = decodeCreatorGhostChallenge(value.replay)
  if (!replay || replay.car !== car || (timeMs !== undefined && replayTimeMs(replay) !== timeMs)) return undefined
  return { trackId, revision: value.revision, replay }
}

function replayTimeMs(replay: CreatorGhostChallenge): number { return Math.round(replay.time * MS_PER_SECOND) }

export function decodeWeeklyRoundGhost(value: unknown, week: number, index: number, timeMs?: number, resolve: ResolveWeeklyCup = weeklyCup): WeeklyRoundGhost | undefined {
  if (!isWeeklyCupId(week) || !object(value)) return undefined
  const event = resolve(week)
  const round = decodeRoundReplay(value, event.trackIds[index], event.car, timeMs)
  return round && matchesRoundSettings(round.replay, event.roundSettings?.[index]) ? round : undefined
}

export function decodeFixedRoundGhost(value: unknown, board: SoloFixedCupBoard, index: number, car: CarId, timeMs?: number): WeeklyRoundGhost | undefined {
  if (!object(value) || value.revision !== 0) return undefined
  const round = decodeRoundReplay(value, CUP_BOARDS[board][index], car, timeMs)
  if (!round || !matchesRoundSettings(round.replay, FIXED_CUP_ROUND_SETTINGS)) return undefined
  const recordedTimeMs = replayTimeMs(round.replay)
  return recordedTimeMs >= 1 && recordedTimeMs <= MAX_ROUND_MS ? round : undefined
}

type DecodeRound = (value: unknown, index: number) => WeeklyRoundGhost | undefined

function decodeGhostRounds(value: unknown, count: number, decodeRound: DecodeRound): readonly WeeklyRoundGhost[] | undefined {
  if (!Array.isArray(value) || value.length !== count) return undefined
  const rounds: WeeklyRoundGhost[] = []
  for (let index = 0; index < count; index++) {
    const round = decodeRound(value[index], index)
    if (!round) return undefined
    rounds.push(round)
  }
  return JSON.stringify(rounds).length <= MAX_WEEKLY_GHOST_JSON ? rounds : undefined
}

export function decodeWeeklyGhostRounds(value: unknown, week: number, times?: readonly number[], resolve: ResolveWeeklyCup = weeklyCup): readonly WeeklyRoundGhost[] | undefined {
  if (!isWeeklyCupId(week) || !Array.isArray(value)) return undefined
  const count = resolve(week).trackIds.length
  if (times && times.length !== count) return undefined
  return decodeGhostRounds(value, count, (round, index) => decodeWeeklyRoundGhost(round, week, index, times?.[index], resolve))
}
export function decodeWeeklySubmissionGhosts(value: unknown, run: CupSubmission, resolve: ResolveWeeklyCup = weeklyCup): readonly WeeklyRoundGhost[] | undefined {
  return run.board === 'weekly-v2' && run.week !== undefined
    ? decodeWeeklyGhostRounds(value, run.week, run.rounds.map(round => round.timeMs), resolve) : undefined
}

export function decodeCupSubmissionGhosts(value: unknown, run: CupSubmission, resolve: ResolveWeeklyCup = weeklyCup): readonly WeeklyRoundGhost[] | undefined {
  const { board, car } = run
  if (!isSoloFixedCupBoard(board)) return decodeWeeklySubmissionGhosts(value, run, resolve)
  const count = CUP_BOARDS[board].length
  if (run.week !== undefined || run.difficulty !== SOLO_CUP_DIFFICULTY || run.rounds.length !== count) return undefined
  return decodeGhostRounds(value, count, (round, index) => decodeFixedRoundGhost(round, board, index, car, run.rounds[index]?.timeMs))
}

function decodeLeaderGhost(value: unknown, decodeRounds: (value: unknown) => readonly WeeklyRoundGhost[] | undefined): WeeklyLeaderGhost | undefined {
  if (!object(value) || !validCupName(value.name) || typeof value.timeMs !== 'number' ||
      !Number.isSafeInteger(value.timeMs) || value.timeMs <= 0) return undefined
  const rounds = decodeRounds(value.rounds)
  if (!rounds || rounds.reduce((sum, round) => sum + replayTimeMs(round.replay), 0) !== value.timeMs) return undefined
  return { name: value.name, timeMs: value.timeMs, rounds }
}

export function decodeWeeklyLeaderGhost(value: unknown, week: number, resolve: ResolveWeeklyCup = weeklyCup): WeeklyLeaderGhost | undefined {
  return decodeLeaderGhost(value, rounds => decodeWeeklyGhostRounds(rounds, week, undefined, resolve))
}

function firstReplayCar(value: unknown): CarId | undefined {
  if (!Array.isArray(value)) return undefined
  const first: unknown = value[0]
  if (!object(first) || !object(first.replay)) return undefined
  return isCarId(first.replay.car) ? first.replay.car : undefined
}

export function decodeFixedLeaderGhost(value: unknown, board: SoloFixedCupBoard, car?: CarId): WeeklyLeaderGhost | undefined {
  return decodeLeaderGhost(value, rounds => {
    const expectedCar = car ?? firstReplayCar(rounds)
    if (!expectedCar) return undefined
    return decodeGhostRounds(rounds, CUP_BOARDS[board].length,
      (round, index) => decodeFixedRoundGhost(round, board, index, expectedCar))
  })
}
