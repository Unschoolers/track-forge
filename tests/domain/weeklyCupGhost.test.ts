import { describe, expect, it } from 'vitest'
import { CUP_BOARDS, weeklyCup, WEEKLY_CUP_START, type CupSubmission } from '@/domain/race/cupLeaderboard'
import { decodeCupSubmissionGhosts, decodeFixedLeaderGhost, decodeFixedRoundGhost, decodeWeeklyLeaderGhost, decodeWeeklySubmissionGhosts } from '@/domain/race/weeklyCupGhost'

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
    expect(decodeCupSubmissionGhosts(rounds, run)).toEqual(rounds)
    expect(decodeWeeklySubmissionGhosts(rounds.slice().reverse(), run)).toBeUndefined()
    expect(decodeWeeklySubmissionGhosts(rounds, { ...run, rounds: run.rounds.map(() => ({ points: 10, timeMs: 9999 })) })).toBeUndefined()
  })
  it('checks the combined time of the published leader', () => {
    expect(decodeWeeklyLeaderGhost({ name: 'Racer', timeMs: 30000, rounds }, week)?.rounds).toEqual(rounds)
    expect(decodeWeeklyLeaderGhost({ name: 'Racer', timeMs: 1, rounds }, week)).toBeUndefined()
  })
})

const fixedBoard = 'curated-v2'
const fixedReplay = { car: 'red', laps: 1, conditions: { difficulty: 'normal', lighting: 'day', weather: 'clear' },
  time: 10, frames: [{ ...pose, t: 0 }, { ...pose, t: 10 }] } as const
const fixedRounds = CUP_BOARDS[fixedBoard].map(trackId => ({ trackId, revision: 0, replay: fixedReplay }))
const fixedRun: CupSubmission = { board: fixedBoard, difficulty: 'normal', car: fixedReplay.car,
  rounds: fixedRounds.map(() => ({ points: 10, timeMs: 10_000 })) }

it('binds fixed Cup publication replays to the ordered course, car and measured time of each round', () => {
  expect(decodeCupSubmissionGhosts(fixedRounds, fixedRun)).toEqual(fixedRounds)
  expect(decodeCupSubmissionGhosts(fixedRounds.slice(1), fixedRun)).toBeUndefined()
  expect(decodeCupSubmissionGhosts(fixedRounds.slice().reverse(), fixedRun)).toBeUndefined()
  expect(decodeCupSubmissionGhosts(fixedRounds, { ...fixedRun, car: 'green' })).toBeUndefined()
  expect(decodeCupSubmissionGhosts(fixedRounds, { ...fixedRun, rounds: fixedRun.rounds.map(round => ({ ...round, timeMs: 9999 })) })).toBeUndefined()
  expect(decodeCupSubmissionGhosts(fixedRounds, { ...fixedRun, board: 'curated-v1' })).toBeUndefined()
})

it('requires the fixed course revision, single run and stock race conditions', () => {
  const finale = { trackId: 'official-rally-finale', revision: 0, replay: fixedReplay }
  const decode = (ghost: unknown) => decodeFixedRoundGhost(ghost, fixedBoard, 2, fixedReplay.car, 10_000)
  expect(decode(finale)).toEqual(finale)
  expect(decode({ ...finale, revision: 1 })).toBeUndefined()
  expect(decode({ ...finale, replay: { ...fixedReplay, laps: 2 } })).toBeUndefined()
  expect(decode({ ...finale, replay: { ...fixedReplay, conditions: undefined } })).toBeUndefined()
  expect(decode({ ...finale, replay: { ...fixedReplay, conditions: { ...fixedReplay.conditions, weather: 'thunderstorm' } } })).toBeUndefined()
})

it('requires a single racer and the exact combined time in a fixed leader replay', () => {
  const leader = { name: 'Racer', timeMs: 30_000, rounds: fixedRounds }
  expect(decodeFixedLeaderGhost(leader, fixedBoard)).toEqual(leader)
  expect(decodeFixedLeaderGhost(leader, fixedBoard, fixedReplay.car)).toEqual(leader)
  expect(decodeFixedLeaderGhost(leader, fixedBoard, 'green')).toBeUndefined()
  expect(decodeFixedLeaderGhost({ ...leader, timeMs: leader.timeMs - 1 }, fixedBoard)).toBeUndefined()
  const mixedCars = fixedRounds.map((round, index) => index === 1 ? { ...round, replay: { ...fixedReplay, car: 'green' } } : round)
  expect(decodeFixedLeaderGhost({ ...leader, rounds: mixedCars }, fixedBoard)).toBeUndefined()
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
