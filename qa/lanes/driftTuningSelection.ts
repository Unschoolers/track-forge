import { DEFAULT_DRIFT_BUILD, DRIFT_ATTRIBUTES, type DriftBuild } from '@/domain/race/driftBuild'
import { median, MIN_DRIFT_REFERENCE_PROFILES, PEDALS, type DriftMeasurement } from './driftReference'

const RANKED_BUILDS = 160
const EXPLORATORY_BUILDS = 160
type Pedals = typeof PEDALS[number]

export function buildKey(build: DriftBuild): string {
  return DRIFT_ATTRIBUTES.map(key => build[key]).join('/')
}

function mean(scores: readonly number[]): number {
  return scores.reduce((total, score) => total + score, 0) / scores.length
}

export function rateRunSet({ build, manual, auto }: DriftMeasurement) {
  if (!manual.length || manual.length !== auto.length) throw new Error('Expected paired manual and auto trials')
  const profiles = manual.filter((score, index) => score > 0 || (auto[index] ?? 0) > 0).length
  const manualMean = mean(manual)
  const autoMean = mean(auto)
  return {
    build, profiles, manualMean, autoMean,
    manualScoring: manual.filter(score => score > 0).length,
    autoScoring: auto.filter(score => score > 0).length,
    mean: (manualMean + autoMean) / PEDALS.length,
    manualPeak: Math.max(...manual), autoPeak: Math.max(...auto),
  }
}

type Rated = ReturnType<typeof rateRunSet>

function byValue<T>(items: readonly T[], value: (item: T) => number) {
  return [...items].sort((a, b) => value(b) - value(a))
}

function bestEligible(items: readonly Rated[]) {
  return byValue(items, item => item.mean).find(item => item.profiles >= MIN_DRIFT_REFERENCE_PROFILES)
}

/** Average relative performance so a high-scoring circuit cannot drown out a short sprint.
 * Every course uses the same car and builds in the same order. */
function rankAcrossCourses(courses: readonly Rated[][]) {
  const first = courses[0]
  if (!first?.length) throw new Error('Missing Drift search results')
  const totals = first.map(row => ({ build: row.build, total: 0, covered: 0 }))
  for (const course of courses) {
    const target = bestEligible(course)?.mean
    if (course.length !== first.length) throw new Error('Drift candidates are misaligned')
    if (!target) continue
    for (const [index, row] of course.entries()) {
      const result = totals[index]
      if (!result || buildKey(result.build) !== buildKey(row.build)) throw new Error('Drift candidates are misaligned')
      if (row.profiles < MIN_DRIFT_REFERENCE_PROFILES) continue
      result.total += row.mean / target
      result.covered++
    }
  }
  return byValue(totals, row => row.total)
}

function roundRobinPicks(rated: readonly Rated[][]) {
  const lists = [rankAcrossCourses(rated).map(row => row.build)]
  for (const rows of rated) {
    for (const key of ['mean', 'manualMean', 'autoMean', 'manualPeak', 'autoPeak'] as const) {
      lists.push(byValue(rows, row => row[key]).map(row => row.build))
    }
  }
  const chosen = new Map([[buildKey(DEFAULT_DRIFT_BUILD), DEFAULT_DRIFT_BUILD]])
  const size = lists[0]?.length ?? 0
  for (let rank = 0; rank < size && chosen.size < RANKED_BUILDS; rank++) {
    for (const list of lists) {
      const build = list[rank]
      if (build) chosen.set(buildKey(build), build)
      if (chosen.size === RANKED_BUILDS) break
    }
  }
  return chosen
}

/** Advance the same number of builds per car. Include both pedal specialists,
 * high single runs, consistent scorers and the best compromises across courses. */
export function shortlistBuilds(courses: readonly DriftMeasurement[][]): DriftBuild[] {
  const rated = courses.map(rows => rows.map(rateRunSet))
  const chosen = roundRobinPicks(rated)
  // Input order is the progressive farthest-point sample. Retest an equal-sized
  // spread independently of how well the archived drivers handled those builds.
  for (const { build } of rated[0] ?? []) {
    if (chosen.size >= RANKED_BUILDS + EXPLORATORY_BUILDS) break
    chosen.set(buildKey(build), build)
  }
  return [...chosen.values()]
}

export function pickSetups(courses: readonly DriftMeasurement[][]) {
  const ratings = courses.map(rows => rows.map(rateRunSet))
  const overall = rankAcrossCourses(ratings).find(row => row.covered === courses.length)
  return {
    locked: overall?.build ?? null,
    specialists: ratings.map(rows => ({
      specialist: bestEligible(rows)?.build ?? null,
      manual: byValue(rows, row => row.manualMean).find(row => row.manualScoring >= MIN_DRIFT_REFERENCE_PROFILES)?.build ?? null,
      auto: byValue(rows, row => row.autoMean).find(row => row.autoScoring >= MIN_DRIFT_REFERENCE_PROFILES)?.build ?? null,
    })),
  }
}

export interface SearchPeak {
  readonly points: number
  readonly build: DriftBuild
  readonly pedals: Pedals
  readonly driver: string
}

interface Panel {
  readonly names: readonly string[]
  readonly rows: readonly DriftMeasurement[]
}

export function findPeaks(panels: readonly Panel[]) {
  return { manual: bestPeak(panels, 'manual'), auto: bestPeak(panels, 'auto') }
}

function bestPeak(panels: readonly Panel[], pedals: Pedals) {
  let best: SearchPeak | null = null
  for (const { names, rows } of panels) {
    for (const row of rows) {
      const peak = peakOf(row, pedals, names)
      if (peak && peak.points > (best?.points ?? 0)) best = peak
    }
  }
  return best
}

function peakOf(row: DriftMeasurement, pedals: Pedals, names: readonly string[]): SearchPeak | null {
  const points = Math.max(...row[pedals])
  if (points <= 0) return null
  const driver = names[row[pedals].indexOf(points)]
  if (!driver) throw new Error('Missing Drift profile')
  return { points, build: row.build, pedals, driver }
}

export function summarizeValidation(row: DriftMeasurement) {
  const { build, mean: average, profiles } = rateRunSet(row)
  const scores = [...row.auto, ...row.manual].filter(score => score > 0).sort((a, b) => a - b)
  return {
    build, mean: average, profiles, scoring: scores.length, trials: row.auto.length + row.manual.length,
    cleanMedian: profiles >= MIN_DRIFT_REFERENCE_PROFILES ? median(scores) : null,
    manual: pedalScores(row.manual), auto: pedalScores(row.auto),
  }
}

function pedalScores(points: readonly number[]) {
  return { mean: mean(points), peak: Math.max(...points), scoring: points.filter(score => score > 0).length, points }
}
