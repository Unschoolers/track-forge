import { expect, it } from 'vitest'
import { CUP_BOARDS, cupBoardFor, cupScore, decodeCupSubmission, decodeCupLeaderboard } from '@/domain/race/cupLeaderboard'
import { createCup, recordCupResult, retryCupRace, advanceCup, completedCupSubmission, DEFAULT_CUP_TRACK_IDS, CURATED_CUP_TRACK_IDS } from '@/application/race/circuitCup'

it('matches the actual official lineups and excludes custom or reordered cups', () => {
  expect(CUP_BOARDS['classic-v1']).toEqual(DEFAULT_CUP_TRACK_IDS)
  expect(CUP_BOARDS['curated-v1']).toEqual(CURATED_CUP_TRACK_IDS)
  expect(cupBoardFor([...CURATED_CUP_TRACK_IDS].reverse())).toBeUndefined()
})

it('publishes only a completed cup with measured times and replaces a retried round', () => {
  let cup = createCup('red', 'hard', CURATED_CUP_TRACK_IDS)
  const standing = (time: number | null) => [{ id: 'player', player: true, car: 'red' as const, place: 1, finishTime: time, lap: 1 }]
  cup = recordCupResult(cup, standing(20))
  expect(completedCupSubmission(cup)).toBeUndefined()
  cup = advanceCup(cup)
  cup = recordCupResult(cup, standing(30))
  cup = retryCupRace(cup)
  cup = advanceCup(recordCupResult(cup, standing(25)))
  const incomplete = recordCupResult(cup, standing(null))
  expect(completedCupSubmission(incomplete)).toBeUndefined()
  const completed = recordCupResult(cup, standing(35))
  const run = completedCupSubmission(completed)
  expect(run).toMatchObject({ board: 'curated-v1', car: 'red', difficulty: 'hard' })
  if (!run) throw new Error('Expected a completed Cup')
  expect(cupScore(run)).toMatchObject({ points: 30, timeMs: 80000 })
  expect(cupScore({ ...run, rounds: run.rounds.map(r => ({ ...r, timeMs: 100000 })) }).rankKey).toBeGreaterThan(cupScore(run).rankKey)
  expect(cupScore({ ...run, rounds: run.rounds.map(() => ({ points: 6, timeMs: 1 })) }).rankKey).toBeGreaterThan(cupScore(run).rankKey)
  expect(decodeCupSubmission({ ...run, rounds: [{ points: 100, timeMs: 1 }] })).toBeUndefined()
  expect(decodeCupSubmission({ ...run, rounds: run.rounds.map(r => ({ ...r, timeMs: -1 })) })).toBeUndefined()
})

it('rejects invalid leaderboard responses and projects only public fields', () => {
  const row = { name: 'Racer', car: 'blue', points: 30, timeMs: 90000, mine: true, userId: '123' }
  expect(decodeCupLeaderboard({ entries: [row], personalBest: row })).toEqual({
    entries: [{ name: 'Racer', car: 'blue', points: 30, timeMs: 90000, mine: true }],
    personalBest: { name: 'Racer', car: 'blue', points: 30, timeMs: 90000, mine: true },
  })
  expect(decodeCupLeaderboard({ entries: [row], personalBest: { ...row, mine: false } })).toBeUndefined()
})
