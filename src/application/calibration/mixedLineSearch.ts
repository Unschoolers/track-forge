import type { CarId, Track } from '@/domain/model'
import { DEFAULT_DRIFT_BUILD } from '@/domain/race/driftBuild'
import type { Layout } from '@/domain/race/driftLayouts'
import { road } from '@/domain/race/driftLayouts'
import { applyDriftAutoThrottle } from '@/domain/race/driftAutoThrottle'
import type { DriftLinePedals, DriftLineWitness } from '@/domain/race/driftLineEvidence'
import { startDriftRun, stepDriftRun } from '@/domain/race/driftRun'
import { mixedDriftLayout } from '@/domain/race/mixedDriftLayout'
import { MIXED_DRIFT_INDEX } from '@/domain/race/mixedCup'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import { emptyLineQuality, isLineQuality, type LineQuality, mergeLineQuality } from '@/domain/race/lineQuality'
import type { CupRoundSettings } from '@/domain/race/cupRoundSettings'
import { adaptiveDriftControls } from './driftPilot'
import { searchProfiles } from './driftSearchProfiles'
import { discoverDriftLine } from './driftLineSearch'
import { discoverRaceLine, type RaceLineWitness } from './raceLineSearch'
import { DRIFT_PEDAL_MODES, type LineStrategy, MAX_LINE_ATTEMPTS, MAX_REFERENCE_ATTEMPTS, type SearchCheckpoint } from './lineSearch'
import {
  type RaceLineSeed, isBoundedInteger, isCheckpointRecord, isDriftLineSeed, isRaceLineSeed, isSearchCheckpoint,
} from './lineSearchCheckpoint'
import {
  appendConvergence, type ConvergenceState, type CupLineConvergence, isConvergenceState, summarizeConvergence,
} from './cupLineConvergence'

export type { CupLineConvergence } from './cupLineConvergence'

export type CupLineWitness = RaceLineWitness & { readonly driftPoints?: number }
export const REFERENCE_ATTEMPTS = 192
export { MAX_REFERENCE_ATTEMPTS }
const REFERENCE_GAIN_FRACTION = 0.01
const CHECKPOINT_VERSION = 1
const MICROS = 1_000_000
const drivers = [...adaptiveDriftControls, ...searchProfiles]
type Report = (attempts: number, best: number | null) => void
export interface CupLineSearchScope {
  readonly strategy?: LineStrategy
  readonly car: CarId
  readonly track: Track
  readonly settings: CupRoundSettings
  readonly index: number
  readonly driftSeconds: number
}

/** Emit the exact applied pedal fractions, so the verified input tape never
 * depends on a preference or asks the server to trust a driver mode. */
function appliedInputs(layout: Layout, car: CarId, pedals: DriftLinePedals, line: DriftLineWitness): CupLineWitness {
  let run = startDriftRun(road(layout), car, layout.laps, layout.seconds)
  const inputs = line.inputs.map(([steering, throttle, braking]) => {
    const request = { steering, throttle, braking }
    const input = pedals === 'auto' ? applyDriftAutoThrottle(run, request) : request
    run = stepDriftRun(run, input)
    return input
  })
  if (run.status !== 'finished' || run.score.banked !== line.points || run.ticks !== inputs.length)
    throw new Error('Drift controls did not reproduce the reference.')
  return { inputs, timeMicros: Math.round(line.finishTicks * RACE_TICK_SECONDS * MICROS), driftPoints: line.points }
}

function bestDrift(layout: Layout, car: CarId, budget: number, report: Report) {
  const half = budget / DRIFT_PEDAL_MODES
  const manual = discoverDriftLine(layout, car, DEFAULT_DRIFT_BUILD, 'manual', {
    budget: half, seeds: drivers, onAttempt: report,
  }).best
  const auto = discoverDriftLine(layout, car, DEFAULT_DRIFT_BUILD, 'auto', {
    budget: half, seeds: drivers,
    onAttempt: (n, points) => report(half + n, Math.max(manual?.points ?? 0, points ?? 0) || null),
  }).best
  return bestDriftWitness(layout, car, manual, auto)
}

function bestDriftWitness(layout: Layout, car: CarId, manual: DriftLineWitness | null, auto: DriftLineWitness | null) {
  if (auto && (!manual || auto.points > manual.points || (auto.points === manual.points && auto.finishTicks < manual.finishTicks)))
    return appliedInputs(layout, car, 'auto', auto)
  return manual ? appliedInputs(layout, car, 'manual', manual) : null
}

export function mixedLine(scope: CupLineSearchScope, budget: number, report: Report): CupLineWitness | null {
  const { track, settings, car, driftSeconds, index } = scope
  if (index === 0) return discoverRaceLine(track, car, settings.laps, budget, { goal: 'best', onAttempt: report }).best
  if (index !== MIXED_DRIFT_INDEX) throw new Error('Unexpected mixed Cup round.')
  return bestDrift(mixedDriftLayout(track, settings.laps, driftSeconds), car, budget, report)
}

interface RaceCheckpoint {
  readonly kind: 'race'
  readonly race: SearchCheckpoint<RaceLineSeed>
}

interface DriftCheckpoint {
  readonly kind: 'drift'
  readonly manual: SearchCheckpoint<string>
  readonly auto: SearchCheckpoint<string>
}

interface RoundCheckpoint {
  readonly version: typeof CHECKPOINT_VERSION
  readonly attempts: number
  readonly convergence: ConvergenceState
  readonly quality: LineQuality
}

type ModeCheckpoint = RaceCheckpoint | DriftCheckpoint
export type CupLineCheckpoint = RoundCheckpoint & ModeCheckpoint

export interface CupLineBatch {
  readonly attempts: number
  readonly best: CupLineWitness | null
  readonly checkpoint: CupLineCheckpoint
  readonly quality: LineQuality
  readonly convergence: CupLineConvergence
}

type CupLineProgress = (attempts: number, budget: number, best: number | null) => void

interface ModeOutcome {
  readonly checkpoint: ModeCheckpoint
  readonly best: CupLineWitness | null
  readonly quality: LineQuality
  readonly values: readonly (number | null)[]
}

function manualAttempts(total: number): number {
  return Math.ceil(total / DRIFT_PEDAL_MODES)
}

function isDriftCheckpoint(value: Record<string, unknown>, attempts: number): boolean {
  if (!isSearchCheckpoint(value.manual, isDriftLineSeed) || !isSearchCheckpoint(value.auto, isDriftLineSeed)) return false
  const manual = manualAttempts(attempts)
  return value.manual.attempts === manual && value.auto.attempts === attempts - manual
}

export function isCupLineCheckpoint(value: unknown): value is CupLineCheckpoint {
  if (!isCheckpointRecord(value) || value.version !== CHECKPOINT_VERSION || !isBoundedInteger(value.attempts, MAX_LINE_ATTEMPTS)) return false
  if (!isConvergenceState(value.convergence, value.attempts) || !isLineQuality(value.quality) || value.quality.attempts !== value.attempts) return false
  if (value.kind === 'race') return isSearchCheckpoint(value.race, isRaceLineSeed) && value.race.attempts === value.attempts
  return value.kind === 'drift' && isDriftCheckpoint(value, value.attempts)
}

function raceBatch(scope: CupLineSearchScope, budget: number, report: Report, checkpoint: RaceCheckpoint | undefined): ModeOutcome {
  const { track, car, settings } = scope
  const race = discoverRaceLine(track, car, settings.laps, budget, { goal: 'best', onAttempt: report, strategy: scope.strategy, continuation: checkpoint?.race ?? null })
  if (!race.checkpoint) throw new Error('Missing Race search checkpoint')
  return { best: race.best, quality: race.quality, values: race.convergence, checkpoint: { kind: 'race', race: race.checkpoint } }
}

function driftConvergence(start: number, incumbent: number | null, manual: readonly number[], auto: readonly number[]) {
  // Count trajectories in a fixed order across worker invocations. The two
  // independent pedal searches never consume randomness from one another.
  const completed = manual.length + auto.length
  let manualIndex = 0
  let autoIndex = 0
  return Array.from({ length: completed }, (_, offset) => {
    const points = (start + offset) % DRIFT_PEDAL_MODES === 0 ? manual[manualIndex++] : auto[autoIndex++]
    if (points === undefined) throw new Error('Missing Drift search attempt')
    incumbent = Math.max(incumbent ?? 0, points) || null
    return incumbent
  })
}

interface BatchRange {
  readonly start: number
  readonly budget: number
  readonly incumbent: number | null
}

function driftBatch(scope: CupLineSearchScope, range: BatchRange, report: Report, checkpoint: DriftCheckpoint | undefined): ModeOutcome {
  const { track, car, settings, driftSeconds } = scope
  const { start, budget, incumbent } = range
  const layout = mixedDriftLayout(track, settings.laps, driftSeconds)
  const manualBudget = manualAttempts(start + budget) - manualAttempts(start)
  const manual = discoverDriftLine(layout, car, DEFAULT_DRIFT_BUILD, 'manual', {
    budget: manualBudget, seeds: drivers, strategy: scope.strategy, continuation: checkpoint?.manual ?? null,
    onAttempt: (attempt, points) => report(attempt, Math.max(incumbent ?? 0, points ?? 0) || null),
  })
  const bestManual = Math.max(incumbent ?? 0, manual.best?.points ?? 0)
  const auto = discoverDriftLine(layout, car, DEFAULT_DRIFT_BUILD, 'auto', {
    budget: budget - manualBudget, seeds: drivers, strategy: scope.strategy, continuation: checkpoint?.auto ?? null,
    onAttempt: (attempt, points) => report(manualBudget + attempt, Math.max(bestManual, points ?? 0) || null),
  })
  if (!manual.checkpoint || !auto.checkpoint) throw new Error('Missing Drift search checkpoint')
  return {
    best: bestDriftWitness(layout, car, manual.best, auto.best),
    values: driftConvergence(start, incumbent, manual.convergence, auto.convergence),
    quality: mergeLineQuality(manual.quality, auto.quality),
    checkpoint: { kind: 'drift', manual: manual.checkpoint, auto: auto.checkpoint },
  }
}

function batchByMode(scope: CupLineSearchScope, range: BatchRange, report: Report, checkpoint: CupLineCheckpoint | undefined): ModeOutcome {
  if (scope.index === 0 && (!checkpoint || checkpoint.kind === 'race')) return raceBatch(scope, range.budget, report, checkpoint)
  if (scope.index === MIXED_DRIFT_INDEX && (!checkpoint || checkpoint.kind === 'drift')) return driftBatch(scope, range, report, checkpoint)
  throw new Error('Unexpected Cup round or line search checkpoint')
}

function validateBatchBudget(budget: number, total: number, checkpoint: CupLineCheckpoint | undefined) {
  if (!isBoundedInteger(budget, MAX_LINE_ATTEMPTS) || total > MAX_LINE_ATTEMPTS || (budget === 0 && !checkpoint)) {
    throw new RangeError(`Cup line search permits up to ${MAX_LINE_ATTEMPTS} total attempts per round`)
  }
}

function batchResult(result: ModeOutcome, attempts: number, previous: CupLineCheckpoint | undefined): CupLineBatch {
  const convergence = appendConvergence(previous?.convergence, previous?.attempts ?? 0, result.values)
  const { best } = result
  if ((best?.driftPoints ?? best?.timeMicros ?? null) !== convergence.values.at(-1)) throw new Error('Cup line incumbent changed during restoration')
  const quality = mergeLineQuality(previous?.quality ?? emptyLineQuality(), result.quality)
  const checkpoint: CupLineCheckpoint = { ...result.checkpoint, version: CHECKPOINT_VERSION, attempts, convergence, quality }
  return { attempts, best, checkpoint, convergence: summarizeConvergence(convergence), quality }
}

/** Checkpoints belong to the immutable course, stock car and settings that produced them. */
export function searchCupLineBatch(scope: CupLineSearchScope, budget: number, previous?: CupLineCheckpoint,
  onAttempt?: CupLineProgress): CupLineBatch {
  return advanceCupLine(scope, budget, previous, onAttempt).batch
}

export function advanceCupLine(scope: CupLineSearchScope, budget: number, previous?: CupLineCheckpoint,
  onAttempt?: CupLineProgress) {
  if (previous && !isCupLineCheckpoint(previous)) throw new Error('Invalid Cup line search checkpoint')
  const start = previous?.attempts ?? 0
  const attempts = start + budget
  validateBatchBudget(budget, attempts, previous)
  const incumbent = previous?.convergence.values.at(-1) ?? null
  const result = batchByMode(scope, { start, budget, incumbent }, (offset, best) => onAttempt?.(start + offset, attempts, best), previous)
  return { batch: batchResult(result, attempts, previous), observations: result.quality, values: result.values }
}

export function getCupLineBest(scope: CupLineSearchScope, checkpoint: CupLineCheckpoint): CupLineWitness | null {
  return searchCupLineBatch(scope, 0, checkpoint).best
}

function needsMoreReferenceAttempts({ best, convergence }: CupLineBatch): boolean {
  if (!best || convergence.recentGain === null) return true
  const target = best.driftPoints ?? best.timeMicros
  return convergence.recentGain >= target * REFERENCE_GAIN_FRACTION
}

/** Report the observed stability of the search, which cannot establish a global optimum. */
export function searchCupLineReference(scope: CupLineSearchScope, onAttempt?: CupLineProgress): CupLineBatch {
  const initial = searchCupLineBatch(scope, REFERENCE_ATTEMPTS, undefined, onAttempt)
  if (!needsMoreReferenceAttempts(initial)) return initial
  return searchCupLineBatch(scope, MAX_REFERENCE_ATTEMPTS - REFERENCE_ATTEMPTS, initial.checkpoint, onAttempt)
}
