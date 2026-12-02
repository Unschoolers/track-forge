import { decodeCreatorGhostChallenge, type CreatorGhostChallenge } from '../track/creatorGhostChallenge.js'
import { weeklyCup, isWeeklyCupId, validCupName, type CupSubmission } from './cupLeaderboard.js'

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
function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
export function decodeWeeklyRoundGhost(value: unknown, week: number, index: number, timeMs?: number): WeeklyRoundGhost | undefined {
  if (!isWeeklyCupId(week) || !object(value)) return undefined
  const event = weeklyCup(week)
  const trackId = event.trackIds[index]
  const replay = decodeCreatorGhostChallenge(value.replay)
  if (!trackId || value.trackId !== trackId || typeof value.revision !== 'number' ||
      !Number.isSafeInteger(value.revision) || value.revision < 0 || !replay ||
      replay.car !== event.car || replay.laps !== 1 ||
      (timeMs !== undefined && Math.round(replay.time * 1000) !== timeMs)) return undefined
  return { trackId, revision: value.revision, replay }
}
export function decodeWeeklyGhostRounds(value: unknown, week: number, times?: readonly number[]): readonly WeeklyRoundGhost[] | undefined {
  if (!isWeeklyCupId(week) || !Array.isArray(value) || value.length !== weeklyCup(week).trackIds.length ||
      (times && times.length !== value.length)) return undefined
  const rounds: WeeklyRoundGhost[] = []
  for (let index = 0; index < value.length; index++) {
    const round = decodeWeeklyRoundGhost(value[index], week, index, times?.[index])
    if (!round) return undefined
    rounds.push(round)
  }
  return JSON.stringify(rounds).length <= MAX_WEEKLY_GHOST_JSON ? rounds : undefined
}
export function decodeWeeklySubmissionGhosts(value: unknown, run: CupSubmission): readonly WeeklyRoundGhost[] | undefined {
  return run.board === 'weekly-v2' && run.week !== undefined
    ? decodeWeeklyGhostRounds(value, run.week, run.rounds.map(round => round.timeMs)) : undefined
}
export function decodeWeeklyLeaderGhost(value: unknown, week: number): WeeklyLeaderGhost | undefined {
  if (!object(value) || !validCupName(value.name) || typeof value.timeMs !== 'number' ||
      !Number.isSafeInteger(value.timeMs) || value.timeMs <= 0) return undefined
  const rounds = decodeWeeklyGhostRounds(value.rounds, week)
  if (!rounds || rounds.reduce((sum, round) => sum + Math.round(round.replay.time * 1000), 0) !== value.timeMs) return undefined
  return { name: value.name, timeMs: value.timeMs, rounds }
}
