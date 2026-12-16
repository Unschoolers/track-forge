import { describe, expect, it } from 'vitest'
import { weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import { decodeWeeklyLeaderGhost, decodeWeeklySubmissionGhosts } from '@/domain/race/weeklyCupGhost'

const week = WEEKLY_CUP_START
const event = weeklyCup(week)
const pose = { x: 0, y: 0, z: 0, angle: 0, structureRunId: null }
const rounds = event.trackIds.map(trackId => ({ trackId, revision: 0,
  replay: { car: event.car, laps: 1, time: 10, frames: [{ ...pose, t: 0 }, { ...pose, t: 10 }], splits: [10] } }))
const run = { board: 'weekly-v2' as const, week, difficulty: 'normal' as const, car: event.car,
  rounds: event.trackIds.map(() => ({ points: 10, timeMs: 10000 })) }
describe('weekly leader replay contract', () => {
  it('accepts only the three exact submitted round replays', () => {
    expect(decodeWeeklySubmissionGhosts(rounds, run)).toEqual(rounds)
    expect(decodeWeeklySubmissionGhosts(rounds.slice().reverse(), run)).toBeUndefined()
    expect(decodeWeeklySubmissionGhosts(rounds, { ...run, rounds: run.rounds.map(() => ({ points: 10, timeMs: 9999 })) })).toBeUndefined()
  })
  it('checks the combined time of the published leader', () => {
    expect(decodeWeeklyLeaderGhost({ name: 'Racer', timeMs: 30000, rounds }, week)?.rounds).toEqual(rounds)
    expect(decodeWeeklyLeaderGhost({ name: 'Racer', timeMs: 1, rounds }, week)).toBeUndefined()
  })
})

it('requires configured laps, lighting and weather in every new round replay', () => {
  const settings = [{ laps: 3, lighting: 'night', weather: 'thunderstorm' }] as const
  const configured = { ...event, trackIds: event.trackIds.slice(0, 1), roundSettings: settings }
  const replay = { ...rounds[0]?.replay, laps: 3, conditions: { difficulty: 'normal', lighting: 'night', weather: 'thunderstorm' } }
  const evidence = [{ ...rounds[0], replay }]
  const submission = { ...run, rounds: run.rounds.slice(0, 1) }
  expect(decodeWeeklySubmissionGhosts(evidence, submission, () => configured)).toHaveLength(1)
  expect(decodeWeeklySubmissionGhosts([{ ...evidence[0], replay: { ...replay, laps: 1 } }], submission, () => configured)).toBeUndefined()
  expect(decodeWeeklySubmissionGhosts([{ ...evidence[0], replay: { ...replay, conditions: { ...replay.conditions, weather: 'clear' } } }], submission, () => configured)).toBeUndefined()
})
