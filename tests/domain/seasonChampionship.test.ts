import { expect, it } from 'vitest'
import { aggregateChampionship, rankFrozenFinish } from '@/domain/race/seasonChampionship'

it('uses competition ranking for equal frozen times and rejects a finish absent from settlement', () => {
  expect(rankFrozenFinish([11, 12, 12, 14], 12)).toBe(2)
  expect(rankFrozenFinish([11, 12, 12, 14], 14)).toBe(4)
  expect(() => rankFrozenFinish([11, 12, 12, 14], 13)).toThrow('frozen')
})

it('counts the best three results and breaks equal point totals by counted finishes', () => {
  const scores = aggregateChampionship([
    { racer: 'a', week: 20815, place: 1 }, { racer: 'a', week: 20822, place: 8 },
    { racer: 'a', week: 20829, place: 8 }, { racer: 'a', week: 20836, place: 10 },
    { racer: 'b', week: 20815, place: 3 }, { racer: 'b', week: 20822, place: 3 },
    { racer: 'b', week: 20829, place: 10 },
  ])
  expect(scores.map(({ racer, total, rank }) => ({ racer, total, rank }))).toEqual([
    { racer: 'a', total: 33, rank: 1 }, { racer: 'b', total: 31, rank: 2 },
  ])
  expect(scores[0]?.results.at(-1)).toEqual({ week: 20836, place: 10, points: 1, counted: false })
  const countback = aggregateChampionship([
    { racer: 'a', week: 20815, place: 1 }, { racer: 'a', week: 20822, place: 7 },
    { racer: 'b', week: 20815, place: 3 }, { racer: 'b', week: 20822, place: 3 },
    { racer: 'b', week: 20829, place: 10 },
  ])
  expect(countback.map(({ rank, total }) => ({ rank, total }))).toEqual([{ rank: 1, total: 31 }, { rank: 2, total: 31 }])
})

it('shares a rank when counted results are identical even if discarded results differ', () => {
  const finishes = ['a', 'b'].flatMap(racer => [20815, 20822, 20829].map(week => ({ racer, week, place: 3 })))
  const board = aggregateChampionship([...finishes, { racer: 'a', week: 20836, place: 4 }, { racer: 'c', week: 20836, place: 1 }])
  expect(board.map(({ rank }) => rank)).toEqual([1, 1, 3])
})
