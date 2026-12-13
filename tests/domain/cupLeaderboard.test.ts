import { expect, it } from 'vitest'
import { featuredPaintCar } from '@/domain/progression/carPaint'
import { CUP_BOARDS, CUP_RANKING, weeklyCupBonusCans, cupPerformanceScore, WEEKLY_CUP_START, weeklyCup, weeklyCupId, cupBoardFor, cupScore, decodeCupSubmission, decodeCupLeaderboard } from '@/domain/race/cupLeaderboard'
import { createCup, createWeeklyCup, createSoloWeeklyCup, recordCupResult, retryCupRace, advanceCup, completedCupSubmission, DEFAULT_CUP_TRACK_IDS, CURATED_CUP_TRACK_IDS } from '@/application/race/circuitCup'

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
  expect(cupPerformanceScore(cupScore(run).timeMs)).toBe(12500)
  expect(cupPerformanceScore(cupScore({ ...run, rounds: run.rounds.map(r => ({ ...r, timeMs: 100000 })) }).timeMs)).toBeLessThan(12500)
  expect(cupPerformanceScore(cupScore({ ...run, rounds: run.rounds.map(() => ({ points: 6, timeMs: 1 })) }).timeMs)).toBeGreaterThan(12500)
  expect(decodeCupSubmission({ ...run, rounds: [{ points: 100, timeMs: 1 }] })).toBeUndefined()
  expect(decodeCupSubmission({ ...run, rounds: run.rounds.map(r => ({ ...r, timeMs: -1 })) })).toBeUndefined()
})

it('derives a higher-is-better score from time only, without using rounded scores for ordering', () => {
  expect(cupPerformanceScore(90000)).toBe(11111)
  expect(cupPerformanceScore(100000)).toBe(10000)
  expect(cupPerformanceScore(60000)).toBe(cupPerformanceScore(60001))
  expect(cupPerformanceScore(180000)).toBe(5555)
  for (const invalid of [0, -1, NaN, Infinity, 1.5]) expect(() => cupPerformanceScore(invalid)).toThrow('Invalid Cup elapsed time')
})

it('rejects invalid leaderboard responses and projects only public fields', () => {
  const row = { name: 'Racer', car: 'blue', points: 30, timeMs: 90000, mine: true, userId: '123' }
  expect(decodeCupLeaderboard({ entries: [row], personalBest: row })).toEqual({
    entries: [{ name: 'Racer', car: 'blue', points: 30, timeMs: 90000, mine: true }],
    personalBest: { name: 'Racer', car: 'blue', points: 30, timeMs: 90000, mine: true },
  })
  expect(decodeCupLeaderboard({ entries: [row], personalBest: row, ranking: CUP_RANKING })?.ranking).toBe(CUP_RANKING)
  expect(decodeCupLeaderboard({ entries: [row], personalBest: row, ranking: 'unknown' })).toBeUndefined()
  expect(decodeCupLeaderboard({ entries: [row], personalBest: { ...row, mine: false } })).toBeUndefined()
})


it('rotates the weekly lineup and collectible at Monday UTC midnight, freezing an ongoing cup', () => {
  const start = Date.UTC(2026, 10, 30)
  expect(weeklyCupId(start)).toBe(WEEKLY_CUP_START)
  expect(weeklyCupId(start + 7 * 86400000 - 1)).toBe(WEEKLY_CUP_START)
  expect(weeklyCupId(start + 7 * 86400000)).toBe(WEEKLY_CUP_START + 7)
  const first = weeklyCup(WEEKLY_CUP_START)
  const second = weeklyCup(WEEKLY_CUP_START + 7)
  expect(first.trackIds).toHaveLength(3)
  expect(second.trackIds).not.toEqual(first.trackIds)
  expect(first.reward).toBe('blue:world-cup-racer')
  expect(second.reward).toBe('yellow:world-cup-racer')
  let cup = createWeeklyCup('green', 'hard', first.week)
  const standing = [{ id: 'player', player: true, car: 'green' as const, place: 1, finishTime: 25, lap: 1 }]
  for (let i = 0; i < 3; i++) cup = advanceCup(recordCupResult(cup, standing))
  const run = completedCupSubmission(cup)
  expect(run).toMatchObject({ board: 'weekly-v1', week: first.week, car: 'green' })
  expect(completedCupSubmission({ ...cup, trackIds: second.trackIds })).toBeUndefined()
  expect(decodeCupSubmission({ ...run, week: first.week + 1 })).toBeUndefined()
  expect(decodeCupSubmission({ ...run, week: undefined })).toBeUndefined()
  expect(decodeCupSubmission({ ...run, board: 'curated-v1' })).toBeUndefined()
})

it('aligns weekly collectible color with the four-car paint boost rotation', () => {
  for (let index = 0; index < 12; index++) {
    const week = WEEKLY_CUP_START + index * 7
    expect(weeklyCup(week).car).toBe(featuredPaintCar(week))
    expect(weeklyCup(week).reward).toBe(featuredPaintCar(week) + ':world-cup-racer')
  }
  expect(Array.from({ length: 9 }, (_, i) => weeklyCup(WEEKLY_CUP_START + i * 7).car)).toEqual(['blue', 'yellow', 'yellow', 'green', 'red', 'blue', 'red', 'green', 'yellow'])
})

it('marks only the special Vintage event and keeps the following Yellow Cup distinct', () => {
  const vintage = weeklyCup(WEEKLY_CUP_START + 7)
  const yellow = weeklyCup(WEEKLY_CUP_START + 14)
  expect(vintage).toMatchObject({ car: 'yellow', special: 'vintage' })
  expect(yellow).toMatchObject({ car: 'yellow', special: null })
  expect(vintage.endsAt).toBe(yellow.startsAt)
  expect(weeklyCup(WEEKLY_CUP_START).special).toBeNull()
  expect(weeklyCup(WEEKLY_CUP_START + 35).special).toBeNull()
})

it('validates rank metadata while supporting older servers', () => {
  const row = { name: 'Me', car: 'blue', points: 30, timeMs: 90000, mine: true }
  const data = { entries: [], personalBest: row, personalRank: 1576, totalPlayers: 2000, neighbors: [] }
  expect(decodeCupLeaderboard(data)).toMatchObject({ personalRank: 1576, totalPlayers: 2000 })
  expect(decodeCupLeaderboard({ ...data, personalRank: 2001 })).toBeUndefined()
  expect(decodeCupLeaderboard({ ...data, personalRank: null })).toBeUndefined()
})
it('defines non-stacking bonus tiers for a future verified weekly board', () => {
  expect([1, 10, 11, 50, 51, 250, 251].map(rank => weeklyCupBonusCans(rank, 1000))).toEqual([20, 20, 10, 10, 5, 5, 0])
  expect(weeklyCupBonusCans(1, 3)).toBe(0)
  expect(() => weeklyCupBonusCans(0, 100)).toThrow()
})

it('keeps solo weekly results separate and rejects AI categories or incomplete rounds', () => {
  let cup = createSoloWeeklyCup(WEEKLY_CUP_START)
  const player = { id: 'player', player: true, car: 'blue' as const, place: 1, finishTime: 25, lap: 1 }
  expect(recordCupResult(cup, [{ ...player, finishTime: null }])).toBe(cup)
  expect(recordCupResult(cup, [player, { ...player, id: 'ai-1', player: false }])).toBe(cup)
  for (let i = 0; i < 3; i++) cup = advanceCup(recordCupResult(cup, [player]))
  const run = completedCupSubmission(cup)
  expect(run).toMatchObject({ board: 'weekly-v2', difficulty: 'normal', week: WEEKLY_CUP_START })
  expect(decodeCupSubmission({ ...run, difficulty: 'hard' })).toBeUndefined()
  expect(decodeCupSubmission({ ...run, car: 'red' })).toBeUndefined()
  expect(completedCupSubmission({ ...cup, car: 'green' })).toBeUndefined()
  expect(createSoloWeeklyCup(WEEKLY_CUP_START + 7).car).toBe('yellow')
  const next = createSoloWeeklyCup(WEEKLY_CUP_START + 7)
  expect(recordCupResult(next, [player])).toBe(next)
  expect(decodeCupSubmission({ ...run, rounds: [{ points: 6, timeMs: 1000 }, ...run!.rounds.slice(1)] })).toBeUndefined()
})


it('decodes only recognized public avatar artwork metadata without private identity', () => {
  const row = { name: 'Racer', car: 'yellow', points: 30, timeMs: 90000, mine: true }
  const valid = { ...row, avatar: { car: 'blue', rarity: 'Legendary', userId: 'private' } }
  expect(decodeCupLeaderboard({ entries: [valid], personalBest: valid })?.entries[0]?.avatar)
    .toEqual({ car: 'blue', rarity: 'Legendary' })
  for (const avatar of [{ car: 'blue', rarity: 'unknown' }, { car: 'invalid', rarity: 'Legendary' }, 'https://example.com/image']) {
    const invalid = { ...row, avatar }
    expect(decodeCupLeaderboard({ entries: [invalid], personalBest: invalid })?.entries[0]).toEqual(row)
  }
})

it('validates optional recorded Weekly Cup builds without inventing legacy metadata', () => {
  const week = Date.UTC(2026, 10, 30) / 86400000
  const run = { board: 'weekly-v2', week, difficulty: 'normal', car: weeklyCup(week).car,
    rounds: [{ points: 10, timeMs: 10000, tuning: null }, { points: 10, timeMs: 20000 },
      { points: 10, timeMs: 30000, tuning: { revision: 'garage-v5', allocation: { speed: 8, acceleration: 2, handling: 5, braking: 5, offroad: 5 } } }] }
  expect(decodeCupSubmission(run)).toEqual(run)
  expect(decodeCupSubmission({ ...run, rounds: [{ ...run.rounds[0], tuning: { revision: 'garage-v5', allocation: { speed: 10, acceleration: 10, handling: 10, braking: 10, offroad: 10 } } }, ...run.rounds.slice(1)] })).toBeUndefined()
})

it('exposes only coherent public round scores and drops mismatched metadata', () => {
  const row = { name: 'Racer', car: 'blue', points: 30, timeMs: 60000, mine: true,
    rounds: [{ points: 10, timeMs: 10000, tuning: null }, { points: 10, timeMs: 20000 }, { points: 10, timeMs: 30000 }] }
  expect(decodeCupLeaderboard({ entries: [row], personalBest: row })?.entries[0]?.rounds).toEqual(row.rounds)
  expect(decodeCupLeaderboard({ entries: [{ ...row, timeMs: 60001 }], personalBest: null })?.entries[0]?.rounds).toBeUndefined()
})
