import { clamp } from '@/domain/geometry/math'
import type { RandomSource } from '@/domain/race/randomSource'
import { replayRandom } from '@/domain/race/replayContract'

export const MAX_LINE_ATTEMPTS = 2000
const SEARCH_SEED = 0x2f598c43
const EXPLORE_EVERY = 5
const BRANCH_EVERY = 3
const FAILURE_LOOKBACK = 180
const LOCAL_BRANCH_SHARE = 0.75
const COARSE_WINDOWS = [12, 24, 48] as const
const FINE_WINDOWS = [2, 4, 8] as const
const STEERING_DELTAS = { coarse: 0.35, fine: 0.12 } as const

export interface LineEdit {
  readonly start: number
  readonly end: number
  readonly branch: boolean
  readonly channel: 'steering' | 'brake' | 'power'
  readonly delta: number
}

export function editedSteering(steering: number, edit: LineEdit) {
  return clamp(steering + edit.delta, -1, 1)
}

export function chooseLineOption<T>(random: RandomSource, values: readonly T[]): T {
  const selection = values[Math.floor(random.next() * values.length)]
  if (selection === undefined) throw new Error('Empty line search portfolio')
  return selection
}

function editStart(ticks: number, salvage: boolean, random: RandomSource) {
  const last = Math.max(0, ticks - 1)
  const first = salvage && random.next() < LOCAL_BRANCH_SHARE ? Math.max(0, last - FAILURE_LOOKBACK) : 0
  return first + Math.floor(random.next() * (last - first + 1))
}

/** Modes own the solver, legal controls and ordering of completed runs.
 * Incomplete paths may extend the search frontier but can never win. */
interface LineProblem<T> {
  readonly initial: T
  readonly seedCount: number
  readonly allowPowerEdit: boolean
  seed(index: number): T
  ticks(trace: T): number
  finished(trace: T): boolean
  value(trace: T): number | null
  better(candidate: T, best: T): boolean
  frontier(previous: T, candidate: T): T
  vary(base: T, edit: LineEdit, random: RandomSource): T
}

function nextEdit<T>(problem: LineProblem<T>, base: T, attempt: number, random: RandomSource): LineEdit {
  const ticks = problem.ticks(base)
  const branch = attempt % BRANCH_EVERY === 0 || ticks === 0
  const coarse = attempt % 2 === 0
  const start = editStart(ticks, branch && !problem.finished(base), random)
  const duration = chooseLineOption(random, coarse ? COARSE_WINDOWS : FINE_WINDOWS)
  const magnitude = coarse ? STEERING_DELTAS.coarse : STEERING_DELTAS.fine
  const delta = chooseLineOption(random, [-magnitude, magnitude])
  const channels: LineEdit['channel'][] = ['steering', 'steering', 'brake']
  if (problem.allowPowerEdit) channels.push('power')
  return { start, end: start + duration, branch, channel: chooseLineOption(random, channels), delta }
}

export interface SearchObserver {
  readonly goal: 'finish' | 'best'
  readonly onAttempt: (completed: number, best: number | null) => void
}

function canWin<T>(problem: LineProblem<T>, candidate: T, best: T | null) {
  return problem.finished(candidate) && problem.value(candidate) !== null && (best === null || problem.better(candidate, best))
}

function validateBudget(budget: number) {
  if (!Number.isInteger(budget) || budget < 1 || budget > MAX_LINE_ATTEMPTS)
    throw new RangeError(`Line search budget must be between 1 and ${MAX_LINE_ATTEMPTS}`)
}

export function searchDrivingLines<T extends object>(problem: LineProblem<T>, budget: number, observer?: SearchObserver) {
  validateBudget(budget)
  const random = replayRandom(SEARCH_SEED)
  let frontier = problem.initial
  let best: T | null = null
  let seedBest: T | null = null
  const convergence: (number | null)[] = []
  for (let attempt = 0; attempt < budget; attempt++) {
    const seed = attempt < problem.seedCount
    const base: T = (attempt % EXPLORE_EVERY === 0 ? frontier : best) ?? frontier
    const candidate: T = seed ? problem.seed(attempt) : problem.vary(base, nextEdit(problem, base, attempt, random), random)
    frontier = problem.frontier(frontier, candidate)
    if (canWin(problem, candidate, best)) best = candidate
    if (seed) seedBest = best
    const value = best ? problem.value(best) : null
    convergence.push(value)
    observer?.onAttempt(attempt + 1, value)
    if (observer?.goal === 'finish' && best) break
  }
  return { best, seedBest, convergence, attempts: convergence.length }
}
