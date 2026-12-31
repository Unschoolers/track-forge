import { checkpointRetry, driftTurn, driftLead } from './checkpointRetry'
import type { CarId } from '@/domain/carId'
import type { DriftBuild } from '@/domain/race/driftBuild'
import { type DriftLineInput, type DriftLinePedals, type DriftLineWitness, MAX_DRIFT_LINE_BUDGET, replayDriftLine } from '@/domain/race/driftLineEvidence'
import { type Layout, normalizeDriftLayout, road } from '@/domain/race/driftLayouts'
import { createLineQualityCollector, type LineQuality, type LineQualityCollector } from '@/domain/race/lineQuality'
import { startDriftRun } from '@/domain/race/driftRun'
import { chooseLineOption, DRIFT_PEDAL_MODES, type LineStrategy, MAX_REFERENCE_ATTEMPTS, type SearchCheckpoint, searchDrivingLines } from '@/application/calibration/lineSearch'
import { restoreDriftLineInputs, saveDriftLineSeed } from './lineSearchCheckpoint'
import { adaptiveDriftControls, type DriftControls } from './driftPilot'
import {
  driftFurthest, type DriftLineTrace, emptyTrace, finishResult, restoreDriftLineTrace, runLineCandidate,
  seedInput, selectFrontier,
} from './driftLineSearchTrace'
import { proposeLineEdit, reuseClampedDriftSteering } from './driftLineSearchMutation'

export interface DriftLineDiscovery {
  readonly attempts: number
  readonly best: DriftLineWitness | null
  readonly bestSeedPoints: number | null
  readonly quality: LineQuality
  readonly checkpoint?: SearchCheckpoint<string>
  /** Incumbent scoring finish after each attempt; zero means none yet. */
  readonly convergence: readonly number[]
}

export interface DriftLineSearchOptions {
  readonly strategy?: LineStrategy | undefined
  readonly budget: number
  readonly continuation?: SearchCheckpoint<string> | null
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

function validateOptions(pedals: DriftLinePedals, { budget, continuation }: DriftLineSearchOptions) {
  const min = continuation === undefined ? 1 : 0
  if (!Number.isInteger(budget) || budget < min || budget > MAX_DRIFT_LINE_BUDGET) {
    throw new RangeError(`Drift line search budget must be between ${min} and ${MAX_DRIFT_LINE_BUDGET}`)
  }
  if (pedals !== 'auto' && pedals !== 'manual') throw new RangeError('Invalid Drift pedal mode')
}

function sameInput(left: DriftLineInput | undefined, right: DriftLineInput | undefined): boolean {
  return left?.[0] === right?.[0] && left?.[1] === right?.[1] && left?.[2] === right?.[2]
}

function duplicateDriftLine(base: DriftLineTrace, trace: DriftLineTrace, start: number): boolean {
  if (base.inputs.length !== trace.inputs.length || !sameInput(base.stoppedOn, trace.stoppedOn)) return false
  for (let tick = start; tick < trace.inputs.length; tick++) {
    if (!sameInput(base.inputs[tick], trace.inputs[tick])) return false
  }
  return true
}

function recordDriftLine(quality: LineQualityCollector, trace: DriftLineTrace, duplicate = false): DriftLineTrace {
  const outcome = duplicate ? 'duplicates' : trace.run.status === 'finished' ? 'finishes' : 'invalid'
  quality.record(outcome, driftFurthest(trace.run), trace.observations)
  return trace
}

function searchTrajectories(initial: DriftLineTrace, pedals: DriftLinePedals, { budget, seeds, onAttempt, continuation, strategy }: DriftLineSearchOptions) {
  const portfolio = seeds.length ? seeds : adaptiveDriftControls
  const drivers = [...adaptiveDriftControls, ...portfolio]
  const quality = createLineQualityCollector()
  const resume = continuation === undefined ? undefined : {
    checkpoint: continuation,
    restore: (tape: string) => restoreDriftLineTrace(initial.run, pedals, restoreDriftLineInputs(tape, pedals)),
    save: saveDriftLineSeed,
  }
  const outcome = searchDrivingLines<DriftLineTrace, string>({
    initial, seedCount: portfolio.length, allowPowerEdit: pedals === 'manual',
    seed(index) {
      const seed = portfolio[index]
      if (!seed) throw new Error('Missing Drift driver')
      return recordDriftLine(quality, runLineCandidate(initial, pedals, seedInput(seed, pedals)))
    },
    ticks: trace => trace.inputs.length,
    finished: trace => trace.run.status === 'finished',
    value: trace => finishResult(trace)?.points ?? null,
    nextTurn: (trace, sector) => driftTurn(trace.checkpoints, sector),
    retryAfter: strategy === 'whole' ? MAX_DRIFT_LINE_BUDGET : MAX_REFERENCE_ATTEMPTS / DRIFT_PEDAL_MODES,
    retry(trace, best) {
      const spare = best.run.limitTicks - (best.splits.at(-1)?.elapsed ?? best.run.ticks)
      return checkpointRetry(trace.splits, best.splits, trace.inputs.length, (split, target) => driftLead(split, target, spare))
    },
    better: betterFinish, frontier: selectFrontier,
    vary(base, edit, random) {
      const driver = chooseLineOption(random, drivers)
      const reused = reuseClampedDriftSteering(base, edit)
      if (reused) return recordDriftLine(quality, reused, true)
      const trace = proposeLineEdit(base, pedals, edit, driver)
      return recordDriftLine(quality, trace, duplicateDriftLine(base, trace, edit.start))
    },
  }, budget, onAttempt ? { goal: 'best', onAttempt } : undefined, resume)
  return {
    attempts: outcome.attempts, best: finishWitness(outcome.best), quality: quality.summary(),
    bestSeedPoints: outcome.checkpoint?.seedValue ?? outcome.seedBest?.run.score.banked ?? null,
    convergence: outcome.convergence.map(value => value ?? 0),
    ...(outcome.checkpoint ? { checkpoint: outcome.checkpoint } : {}),
  }
}

/** Offline anytime local search. Seed drivers provide incumbents, not a score ceiling.
 * The budget counts candidate trajectories, including invalid or duplicate ones.
 * Every candidate uses the production solver; only the final witness is re-run.
 */
export function discoverDriftLine(layout: Layout, car: CarId, build: DriftBuild, pedals: DriftLinePedals,
  options: DriftLineSearchOptions): DriftLineDiscovery {
  validateOptions(pedals, options)
  const course = normalizeDriftLayout(layout)
  const initial = emptyTrace(startDriftRun(road(course), car, course.laps, course.seconds, { build }))
  const result = searchTrajectories(initial, pedals, options)
  verifyWitness(course, car, build, pedals, result.best)
  return result
}
