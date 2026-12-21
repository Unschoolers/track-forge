import { SEASON_CHAMPIONSHIP } from '../progression/winterEdition.js'
export { SEASON_CHAMPIONSHIP } from '../progression/winterEdition.js'
import { validCupName } from './cupLeaderboard.js'

export const CHAMPIONSHIP_BOARD_LIMIT = 25

export type ChampionshipCupStatus = 'scheduled' | 'open' | 'settling' | 'settled'
export interface ChampionshipCup {
  readonly week: number
  readonly status: ChampionshipCupStatus
  readonly title?: string
  readonly endsAt?: number
}
interface Finish {
  readonly racer: string
  readonly week: number
  readonly place: number
}
interface Result extends Omit<Finish, 'racer'> {
  readonly points: number
  readonly counted: boolean
}
interface Score {
  readonly rank: number
  readonly total: number
  readonly results: readonly Result[]
}
export interface ChampionshipEntry extends Score {
  readonly name: string
  readonly mine: boolean
}
export interface ChampionshipStandings {
  readonly seasonId: string
  readonly cups: readonly ChampionshipCup[]
  readonly entries: readonly ChampionshipEntry[]
  readonly mine: ChampionshipEntry | null
  readonly final: boolean
}

export interface ChampionshipRoster {
  readonly id: string
  readonly weeks: readonly number[]
}

export function rankFrozenFinish(times: readonly number[], time: number): number {
  let start = 0
  let end = times.length
  while (start < end) {
    const middle = Math.floor((start + end) / 2)
    const candidate = times[middle]
    if (candidate === undefined) throw new Error('Invalid frozen Cup standings.')
    if (candidate < time) start = middle + 1
    else end = middle
  }
  if (times[start] !== time) throw new Error('Championship finish is missing from frozen Cup standings.')
  return start + 1
}

function countedResults(finishes: readonly Omit<Finish, 'racer'>[]): Omit<Score, 'rank'> {
  const ordered = [...finishes].sort((before, after) => before.place - after.place || before.week - after.week)
  const results = ordered.map(({ week, place }, index) =>
    ({ week, place, points: SEASON_CHAMPIONSHIP.points[place - 1] ?? 0, counted: index < SEASON_CHAMPIONSHIP.countedCups }))
  return { total: results.reduce((sum, result) => sum + (result.counted ? result.points : 0), 0),
    results: results.sort((before, after) => before.week - after.week) }
}

function compareCountback(left: readonly number[], right: readonly number[]): number {
  for (let i = 0; i < SEASON_CHAMPIONSHIP.countedCups; i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0)
    if (difference) return -difference
  }
  return 0
}

function countback(results: readonly Result[]): number[] {
  return results.filter(result => result.counted).map(result => result.points).sort((before, after) => after - before)
}

export function aggregateChampionship(finishes: readonly Finish[], roster: Pick<ChampionshipRoster, 'weeks'> = SEASON_CHAMPIONSHIP): readonly (Score & { racer: string })[] {
  const byRacer = new Map<string, Finish[]>()
  for (const finish of finishes) {
    if (!roster.weeks.includes(finish.week) || !SEASON_CHAMPIONSHIP.points[finish.place - 1]) continue
    const group = byRacer.get(finish.racer) ?? []
    group.push(finish)
    byRacer.set(finish.racer, group)
  }
  const scores = [...byRacer].map(([racer, group]) => {
    const score = countedResults(group)
    return { racer, score, countback: countback(score.results) }
  })
  const compare = (left: (typeof scores)[number], right: (typeof scores)[number]) =>
    right.score.total - left.score.total || compareCountback(left.countback, right.countback)
  scores.sort((left, right) => compare(left, right) || left.racer.localeCompare(right.racer))
  let rank = 0
  return scores.map((current, index) => {
    const previous = scores[index - 1]
    if (!previous || compare(previous, current) !== 0) rank = index + 1
    return { racer: current.racer, rank, ...current.score }
  })
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validResult(value: unknown, cups: readonly ChampionshipCup[]): value is Result {
  if (!record(value) || typeof value.place !== 'number' || !Number.isSafeInteger(value.place) || value.place < 1) return false
  const points = SEASON_CHAMPIONSHIP.points[value.place - 1]
  return points !== undefined && value.points === points && typeof value.counted === 'boolean' &&
    cups.some(cup => cup.week === value.week && cup.status === 'settled')
}

function validEntry(value: unknown, cups: readonly ChampionshipCup[]): value is ChampionshipEntry {
  if (!record(value) || !validCupName(value.name) || typeof value.mine !== 'boolean' || typeof value.rank !== 'number' ||
      !Number.isSafeInteger(value.rank) || value.rank < 1 || !Array.isArray(value.results) || !value.results.every(result => validResult(result, cups))) return false
  const results: Result[] = value.results
  if (!results.length || new Set(results.map(result => result.week)).size !== results.length) return false
  const expected = countedResults(results)
  return expected.total === value.total &&
    results.every(result => result.counted === expected.results.find(item => item.week === result.week)?.counted)
}

function validCup(value: unknown, week: number | undefined): value is ChampionshipCup {
  if (!record(value) || value.week !== week) return false
  if (value.status === 'scheduled' && value.endsAt === undefined && value.title === undefined) return true
  return (value.status === 'scheduled' || value.status === 'open' || value.status === 'settling' || value.status === 'settled') &&
    typeof value.title === 'string' && value.title.length > 0 && typeof value.endsAt === 'number' && Number.isSafeInteger(value.endsAt)
}

export function decodeChampionshipStandings(value: unknown, roster: ChampionshipRoster = SEASON_CHAMPIONSHIP): ChampionshipStandings | undefined {
  if (!record(value) || value.seasonId !== roster.id || !Array.isArray(value.cups) || !roster.weeks.length ||
      value.cups.length !== roster.weeks.length || !value.cups.every((cup, index) => validCup(cup, roster.weeks[index]))) return undefined
  const cups: ChampionshipCup[] = value.cups
  if (value.final !== cups.every(cup => cup.status === 'settled') || !Array.isArray(value.entries) ||
      value.entries.length > CHAMPIONSHIP_BOARD_LIMIT || !value.entries.every(entry => validEntry(entry, cups)) ||
      (value.mine !== null && (!validEntry(value.mine, cups) || !value.mine.mine))) return undefined
  return { seasonId: roster.id, cups, entries: value.entries, mine: value.mine, final: value.final }
}
