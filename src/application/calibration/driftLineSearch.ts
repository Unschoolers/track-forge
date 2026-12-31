import type { CarId } from '@/domain/carId'
import type { DriftBuild } from '@/domain/race/driftBuild'
import { type DriftLinePedals, type DriftLineWitness, MAX_DRIFT_LINE_BUDGET, replayDriftLine } from '@/domain/race/driftLineEvidence'
import { type Layout, normalizeDriftLayout, road } from '@/domain/race/driftLayouts'
import { startDriftRun } from '@/domain/race/driftRun'
import { chooseLineOption, searchDrivingLines } from '@/application/calibration/lineSearch'
import { adaptiveDriftControls, type DriftControls } from './driftPilot'
import {
  type DriftLineTrace, emptyTrace, finishResult, runLineCandidate,
  seedInput, selectFrontier,
} from './driftLineSearchTrace'
import { proposeLineEdit } from './driftLineSearchMutation'

export interface DriftLineDiscovery {
  readonly attempts: number
  readonly best: DriftLineWitness | null
  readonly bestSeedPoints: number | null
  /** Incumbent scoring finish after each attempt; zero means none yet. */
  readonly convergence: readonly number[]
}

export interface DriftLineSearchOptions {
  readonly budget: number
  readonly onAttempt?: (attempts: number, best: number | null) => void
  readonly seeds: readonly DriftControls[]
}

function betterFinish(candidate: DriftLineTrace, best: DriftLineTrace): boolean {
  const result = finishResult(candidate)
  if (!result) return false
  const incumbent = finishResult(best)
  if (!incumbent || result.points !== incumbent.points) return result.points > (incumbent?.points ?? 0)
  return result.finishTicks < incumbent.finishTicks
}

function finishWitness(candidate: DriftLineTrace | null): DriftLineDiscovery['best'] {
  const result = candidate && finishResult(candidate)
  return candidate && result ? { ...result, inputs: candidate.inputs } : null
}

function verifyWitness(layout: Layout, car: CarId, build: DriftBuild, pedals: DriftLinePedals, best: DriftLineDiscovery['best']) {
  if (!best) return
  const verified = replayDriftLine(layout, car, build, pedals, best.inputs)
  if (!verified || verified.points !== best.points || verified.finishTicks !== best.finishTicks || verified.gates !== best.gates) {
    throw new Error('Drift line optimizer produced an inconsistent replay witness')
  }
}

function validateOptions(pedals: DriftLinePedals, budget: number) {
  if (!Number.isInteger(budget) || budget < 1 || budget > MAX_DRIFT_LINE_BUDGET) {
    throw new RangeError(`Drift line search budget must be between 1 and ${MAX_DRIFT_LINE_BUDGET}`)
  }
  if (pedals !== 'auto' && pedals !== 'manual') throw new RangeError('Invalid Drift pedal mode')
}

function searchTrajectories(initial: DriftLineTrace, pedals: DriftLinePedals, { budget, seeds, onAttempt }: DriftLineSearchOptions) {
  const portfolio = seeds.length ? seeds : adaptiveDriftControls
  const drivers = [...adaptiveDriftControls, ...portfolio]
  const outcome = searchDrivingLines<DriftLineTrace>({
    initial, seedCount: portfolio.length, allowPowerEdit: pedals === 'manual',
    seed(index) {
      const seed = portfolio[index]
      if (!seed) throw new Error('Missing Drift driver')
      return runLineCandidate(initial, pedals, seedInput(seed, pedals))
    },
    ticks: trace => trace.inputs.length,
    finished: trace => trace.run.status === 'finished',
    value: trace => finishResult(trace)?.points ?? null,
    better: betterFinish, frontier: selectFrontier,
    vary: (base, edit, random) => proposeLineEdit(base, pedals, edit, chooseLineOption(random, drivers)),
  }, budget, onAttempt ? { goal: 'best', onAttempt } : undefined)
  return {
    attempts: outcome.attempts, best: finishWitness(outcome.best),
    bestSeedPoints: outcome.seedBest?.run.score.banked ?? null, convergence: outcome.convergence.map(value => value ?? 0),
  }
}

/** Offline anytime local search. Seed drivers provide incumbents, not a score ceiling.
 * The budget counts candidate trajectories, including invalid or duplicate ones.
 * Every candidate uses the production solver; only the final witness is re-run.
 */
export function discoverDriftLine(layout: Layout, car: CarId, build: DriftBuild, pedals: DriftLinePedals,
  options: DriftLineSearchOptions): DriftLineDiscovery {
  validateOptions(pedals, options.budget)
  const course = normalizeDriftLayout(layout)
  const initial = emptyTrace(startDriftRun(road(course), car, course.laps, course.seconds, { build }))
  const result = searchTrajectories(initial, pedals, options)
  verifyWitness(course, car, build, pedals, result.best)
  return result
}
