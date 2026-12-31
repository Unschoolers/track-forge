import { clamp } from '@/domain/geometry/math'
import type { RandomSource } from '@/domain/race/randomSource'
import { replayRandom } from '@/domain/race/replayContract'
import type { RetryWindow } from './checkpointRetry'

export const MAX_REFERENCE_ATTEMPTS = 384
export const MAX_LINE_ATTEMPTS = 2000
export const CUP_SEARCH_BUDGET = MAX_LINE_ATTEMPTS + (MAX_LINE_ATTEMPTS - MAX_REFERENCE_ATTEMPTS)
export const DRIFT_PEDAL_MODES = 2
export type LineStrategy = 'whole' | 'sectors'
const SEARCH_SEED = 0x2f598c43
const EXPLORE_EVERY = 5
const BRANCH_EVERY = 3
const FAILURE_LOOKBACK = 180
const LOCAL_BRANCH_SHARE = 0.75
const COARSE_WINDOWS = [12, 24, 48] as const
const FINE_WINDOWS = [2, 4, 8] as const
const STEERING_DELTAS = { coarse: 0.35, fine: 0.12 } as const
export const MAX_DRAWS_PER_ATTEMPT = 6
export const MAX_LINE_EDIT_DURATION = Math.max(...COARSE_WINDOWS, ...FINE_WINDOWS)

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
  readonly retryAfter: number
  retry(candidate: T, best: T): RetryWindow | undefined
  nextTurn(trace: T, sector: RetryWindow): number | undefined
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

export interface SearchCheckpoint<S> {
  readonly attempts: number
  readonly draws: number
  readonly seedValue: number | null
  readonly best: S | null
  /** Null means the frontier and incumbent are the same trace. */
  readonly frontier: S | null
}

interface SearchResume<T, S> {
  readonly checkpoint?: SearchCheckpoint<S> | null | undefined
  readonly restore: (state: S) => T
  readonly save: (trace: T) => S
}

interface CandidateSources<T> {
  readonly frontier: T
  readonly best: T | null
}

interface SearchOutcome<T, S> {
  readonly best: T | null
  readonly seedBest: T | null
  readonly convergence: readonly (number | null)[]
  readonly attempts: number
  readonly checkpoint?: SearchCheckpoint<S>
}

function validateBudget(budget: number, completed: number, resuming: boolean) {
  if (!Number.isSafeInteger(budget) || budget < (resuming ? 0 : 1) || completed + budget > MAX_LINE_ATTEMPTS)
    throw new RangeError(`Line search budget out of range (maximum ${MAX_LINE_ATTEMPTS} total attempts)`)
}

function positionedRandom(previousDraws: number) {
  const random = replayRandom(SEARCH_SEED)
  for (let skipped = 0; skipped < previousDraws; skipped++) random.next()
  let draws = previousDraws
  return {
    next() {
      draws++
      return random.next()
    },
    draws: () => draws,
  }
}

// Branches let the pilot re-plan the exit. Try changing the approach before
// the next turn, even when that means rewinding across a timing gate.
export function approachEdit(edit: LineEdit, sector: RetryWindow, turn?: number): LineEdit {
  const end = turn && turn <= sector.end ? turn : sector.end
  const begin = turn ? Math.max(0, end - MAX_LINE_EDIT_DURATION) : sector.start
  const start = begin + edit.start % (end - begin)
  return { ...edit, start, end: start + edit.end - edit.start }
}

function nextCandidate<T>(problem: LineProblem<T>, sources: CandidateSources<T>, attempt: number, random: RandomSource): T {
  if (attempt < problem.seedCount) return problem.seed(attempt)
  const explore = attempt % EXPLORE_EVERY === 0
  const base = explore ? sources.frontier : sources.best ?? sources.frontier
  const edit = nextEdit(problem, base, attempt, random)
  if (explore && sources.best && base !== sources.best && attempt >= problem.retryAfter) {
    const sector = problem.retry(base, sources.best)
    if (sector) {
      const turn = edit.branch ? problem.nextTurn(base, sector) : undefined
      return problem.vary(base, approachEdit(edit, sector, turn), random)
    }
  }
  return problem.vary(base, edit, random)
}

// Reuse the alternate trace slot for one promising prefix between explorations.
// It is restored by the same replay as a normal frontier and never wins on splits.
function alternate<T>(problem: LineProblem<T>, previous: T, candidate: T, best: T | null, attempt: number): T {
  if (!best || attempt < problem.retryAfter) return problem.frontier(previous, candidate)
  const kept = attempt % EXPLORE_EVERY === 0 ? best : previous
  if (candidate === best) return best
  const opportunity = problem.retry(candidate, best)
  if (!opportunity) return kept
  const previousGain = kept === best ? 0 : problem.retry(kept, best)?.gain ?? 0
  return opportunity.gain >= previousGain ? candidate : kept
}

function restoreSources<T extends object, S>(problem: LineProblem<T>, resume?: SearchResume<T, S>): CandidateSources<T> {
  const checkpoint = resume?.checkpoint
  if (!resume || !checkpoint) return { best: null, frontier: problem.initial }
  const best = checkpoint.best === null ? null : resume.restore(checkpoint.best)
  if (best && !canWin(problem, best, null)) throw new Error('Invalid line search incumbent')
  const frontier = checkpoint.frontier === null ? best : resume.restore(checkpoint.frontier)
  if (!frontier) throw new Error('Missing line search frontier')
  return { best, frontier }
}

function saveSearch<T extends object, S>(resume: SearchResume<T, S>, sources: CandidateSources<T>, position: {
  attempts: number; draws: number; seedValue: number | null
}): SearchCheckpoint<S> {
  const { best, frontier } = sources
  return { ...position, best: best ? resume.save(best) : null, frontier: frontier === best ? null : resume.save(frontier) }
}

interface AttemptRange {
  readonly completed: number
  readonly budget: number
  readonly random: RandomSource
}

function evaluateSearch<T extends object>(problem: LineProblem<T>, sources: CandidateSources<T>, range: AttemptRange,
  observer?: SearchObserver) {
  const { completed, budget, random } = range
  let { best, frontier } = sources
  let seedBest: T | null = null
  const convergence: (number | null)[] = []
  for (let offset = 0; offset < budget; offset++) {
    const attempt = completed + offset
    const candidate = nextCandidate(problem, { best, frontier }, attempt, random)
    if (canWin(problem, candidate, best)) best = candidate
    frontier = alternate(problem, frontier, candidate, best, attempt)
    if (attempt < problem.seedCount) seedBest = best
    const value = best ? problem.value(best) : null
    convergence.push(value)
    observer?.onAttempt(offset + 1, value)
    if (observer?.goal === 'finish' && best) break
  }
  return { frontier, result: { best, seedBest, convergence, attempts: convergence.length } }
}

export function searchDrivingLines<T extends object, S = never>(problem: LineProblem<T>, budget: number,
  observer?: SearchObserver, resume?: SearchResume<T, S>): SearchOutcome<T, S> {
  const previous = resume?.checkpoint
  const completed = previous?.attempts ?? 0
  validateBudget(budget, completed, resume !== undefined)
  const random = positionedRandom(previous?.draws ?? 0)
  const restored = restoreSources(problem, resume)
  const { frontier, result } = evaluateSearch(problem, restored, { completed, budget, random }, observer)
  if (!resume) return result
  const seedValue = result.seedBest ? problem.value(result.seedBest) : previous?.seedValue ?? null
  const checkpoint = saveSearch(resume, { best: result.best, frontier }, { attempts: completed + result.attempts, draws: random.draws(), seedValue })
  return { ...result, checkpoint }
}
