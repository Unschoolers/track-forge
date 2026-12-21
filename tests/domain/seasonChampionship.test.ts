import { expect, it } from 'vitest'
import { aggregateChampionship, decodeChampionshipStandings, rankFrozenFinish } from '@/domain/race/seasonChampionship'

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

it('awards the exact ten-place points table and omits rank eleven and zero', () => {
  const places = Array.from({ length: 12 }, (_, place) => ({ racer: `racer-${place}`, week: 20815, place }))
  expect(aggregateChampionship(places).map(({ racer, total, results }) => [racer, total, results.length])).toEqual([
    ['racer-1', 25, 1], ['racer-2', 18, 1], ['racer-3', 15, 1], ['racer-4', 12, 1], ['racer-5', 10, 1],
    ['racer-6', 8, 1], ['racer-7', 6, 1], ['racer-8', 4, 1], ['racer-9', 2, 1], ['racer-10', 1, 1],
  ])
  expect(aggregateChampionship([])).toEqual([])
})

it('counts only recorded scoring finishes across a partial season', () => {
  expect(aggregateChampionship([
    { racer: 'racer', week: 20829, place: 2 },
    { racer: 'racer', week: 20815, place: 4 },
    { racer: 'racer', week: 20836, place: 11 },
  ])).toEqual([{ racer: 'racer', rank: 1, total: 30, results: [
    { week: 20815, place: 4, points: 12, counted: true },
    { week: 20829, place: 2, points: 18, counted: true },
  ] }])
})

it.each([
  { places: [10, 5, 1, 3], droppedWeek: 20815 },
  { places: [3, 10, 5, 1], droppedWeek: 20822 },
  { places: [1, 3, 10, 5], droppedWeek: 20829 },
  { places: [5, 1, 3, 10], droppedWeek: 20836 },
])('identifies the same three best finish values when Cup $droppedWeek holds the weakest result', ({ places, droppedWeek }) => {
  const weeks = [20815, 20822, 20829, 20836]
  const [score] = aggregateChampionship(weeks.map((week, index) => ({ racer: 'racer', week, place: places[index] ?? 0 })).reverse())
  expect(score?.total).toBe(50)
  expect(score?.results.map(result => result.week)).toEqual(weeks)
  expect(score?.results.filter(result => !result.counted)).toEqual([{ week: droppedWeek, place: 10, points: 1, counted: false }])
})

it('breaks a season tie on the second-best counted result when the best results match', () => {
  const board = aggregateChampionship([
    { racer: 'a', week: 20815, place: 1 }, { racer: 'a', week: 20822, place: 5 }, { racer: 'a', week: 20829, place: 7 },
    { racer: 'z', week: 20815, place: 1 }, { racer: 'z', week: 20822, place: 3 }, { racer: 'z', week: 20829, place: 10 },
  ])
  expect(board.map(({ racer, rank, total }) => ({ racer, rank, total }))).toEqual([
    { racer: 'z', rank: 1, total: 41 }, { racer: 'a', rank: 2, total: 41 },
  ])
})

const settledCup = { week: 20815, status: 'settled', title: 'Red Fury', endsAt: Date.UTC(2026, 11, 28) }
const winningResult = { week: 20815, place: 1, points: 25, counted: true }
const personalEntry = { name: 'Test driver', mine: true, rank: 1, total: 25, results: [winningResult] }
const partialStandings = {
  seasonId: 'winter-legends-2026',
  cups: [settledCup, ...[20822, 20829, 20836].map(week => ({ week, status: 'scheduled' }))],
  entries: [personalEntry],
  mine: personalEntry,
  final: false,
}

it('decodes partial standings with both a settled result and unpublished Cups', () => {
  expect(decodeChampionshipStandings(partialStandings)).toEqual(partialStandings)
})

it('uses the selected season roster for points and validates that exact roster on the wire', () => {
  const roster = { id: '76b298c4-39f0-4137-95ad-341d5ab671f4', weeks: [20843, 20850, 20857] }
  const [score] = aggregateChampionship([
    { racer: 'mine', week: 20843, place: 2 }, { racer: 'mine', week: 20850, place: 4 },
    { racer: 'mine', week: 20857, place: 1 }, { racer: 'mine', week: 20864, place: 1 },
    { racer: 'legacy', week: 20815, place: 1 },
  ], roster)
  const mine = { name: 'Test driver', mine: true, rank: score?.rank, total: score?.total, results: score?.results }
  const cups = roster.weeks.map(week => ({ ...settledCup, week }))
  const body = { seasonId: roster.id, final: true, cups, entries: [mine], mine }
  expect(score?.total).toBe(55)
  expect(score?.results.map(({ week }) => week)).toEqual(roster.weeks)
  expect(decodeChampionshipStandings(body, roster)).toEqual(body)
  expect(decodeChampionshipStandings(body)).toBeUndefined()
  expect(decodeChampionshipStandings({ ...body, cups: [...cups].reverse() }, roster)).toBeUndefined()
})

it.each([
  { reason: 'wrong season', patch: { seasonId: 'other-season' } },
  { reason: 'missing Cup', patch: { cups: partialStandings.cups.slice(0, 3) } },
  { reason: 'out-of-order Cup', patch: { cups: [...partialStandings.cups].reverse() } },
  { reason: 'settled Cup without a close', patch: { cups: [{ ...settledCup, endsAt: undefined }, ...partialStandings.cups.slice(1)] } },
  { reason: 'premature final status', patch: { final: true } },
  { reason: 'personal row marked as another driver', patch: { mine: { ...personalEntry, mine: false } } },
  { reason: 'rank zero', patch: { entries: [{ ...personalEntry, rank: 0 }] } },
  { reason: 'incorrect total', patch: { entries: [{ ...personalEntry, total: 26 }] } },
  { reason: 'incorrect place points', patch: { entries: [{ ...personalEntry, total: 18, results: [{ ...winningResult, points: 18 }] }] } },
  { reason: 'unsettled Cup result', patch: { entries: [{ ...personalEntry, results: [{ ...winningResult, week: 20822 }] }] } },
  { reason: 'duplicate Cup result', patch: { entries: [{ ...personalEntry, total: 50, results: [winningResult, winningResult] }] } },
  { reason: 'missing counted result', patch: { entries: [{ ...personalEntry, total: 0, results: [{ ...winningResult, counted: false }] }] } },
  { reason: 'oversized board', patch: { entries: Array.from({ length: 26 }, () => personalEntry) } },
])('rejects malformed standings with $reason', ({ patch }) => {
  expect(decodeChampionshipStandings({ ...partialStandings, ...patch })).toBeUndefined()
})

it('rejects a consistent point sum if the dropped score beats a counted finish', () => {
  const cups = [20815, 20822, 20829, 20836].map(week => ({ ...settledCup, week }))
  const results = cups.map(({ week }, index) => ({ week, place: index + 1, points: [25, 18, 15, 12][index], counted: index !== 0 }))
  const entry = { ...personalEntry, results, total: 45 }
  const invalid = { ...partialStandings, final: true, cups, entries: [entry], mine: entry }
  expect(decodeChampionshipStandings(invalid)).toBeUndefined()
})
