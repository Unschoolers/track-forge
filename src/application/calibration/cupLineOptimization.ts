import { isLineQuality, mergeLineQuality, type LineQuality } from '@/domain/race/lineQuality'
import { appendConvergence, isConvergenceState, type ConvergenceState } from './cupLineConvergence'
import { CUP_SEARCH_BUDGET, MAX_LINE_ATTEMPTS, MAX_REFERENCE_ATTEMPTS } from './lineSearch'
import { isCheckpointRecord } from './lineSearchCheckpoint'
import { advanceCupLine, getCupLineBest, isCupLineCheckpoint, type CupLineCheckpoint, type CupLineSearchScope } from './mixedLineSearch'

/** Reuse the identical prefix. The second strategy competes against a complete
 * run, never a splice of two unrelated vehicle or scoring states. */
export interface CupOptimization {
  readonly whole: CupLineCheckpoint
  readonly sectors?: CupLineCheckpoint
  readonly quality: LineQuality
  readonly convergence: ConvergenceState
}

function validBranches(whole: CupLineCheckpoint, sectors: unknown) {
  if (!whole.attempts) return false
  if (whole.attempts < MAX_REFERENCE_ATTEMPTS) return sectors === undefined
  return isCupLineCheckpoint(sectors) && sectors.kind === whole.kind && sectors.attempts >= MAX_REFERENCE_ATTEMPTS &&
    (whole.attempts === MAX_LINE_ATTEMPTS || sectors.attempts === MAX_REFERENCE_ATTEMPTS)
}

function lineValue(state?: CupLineCheckpoint) {
  return state?.convergence.values.at(-1) ?? null
}

function better(drift: boolean, left: number | null, right: number | null) {
  if (left === null) return right
  if (right === null) return left
  return drift ? Math.max(left, right) : Math.min(left, right)
}

export function isCupOptimization(value: unknown): value is CupOptimization {
  if (!isCheckpointRecord(value) || !isCupLineCheckpoint(value.whole) || !isLineQuality(value.quality)) return false
  const { whole, sectors, quality, convergence } = value
  if (!validBranches(whole, sectors)) return false
  const other = isCupLineCheckpoint(sectors) ? sectors : undefined
  const completed = whole.attempts + (other ? other.attempts - MAX_REFERENCE_ATTEMPTS : 0)
  const best = better(whole.kind === 'drift', lineValue(whole), lineValue(other))
  return completed === quality.attempts && isConvergenceState(convergence, completed) && best === convergence.values.at(-1)
}

function boundary(completed: number) {
  if (completed < MAX_REFERENCE_ATTEMPTS) return MAX_REFERENCE_ATTEMPTS
  return completed < MAX_LINE_ATTEMPTS ? MAX_LINE_ATTEMPTS : CUP_SEARCH_BUDGET
}

/** Stop exactly at the fork or strategy change. Only new observations count. */
export function optimizeLines(scope: CupLineSearchScope, requested: number, previous?: CupOptimization): CupOptimization {
  const completed = previous?.quality.attempts ?? 0
  const count = Math.min(requested, boundary(completed) - completed)
  if (!Number.isSafeInteger(count) || count < 1) throw new RangeError('No remaining calibration work.')
  const challenge = completed >= MAX_LINE_ATTEMPTS
  const active = challenge ? previous?.sectors : previous?.whole
  const strategy = challenge ? 'sectors' : 'whole'
  const { batch, observations, values } = advanceCupLine({ ...scope, strategy }, count, active)
  return mergeSearch(previous, batch.checkpoint, observations, values)
}

function mergeSearch(previous: CupOptimization | undefined, active: CupLineCheckpoint,
  observations: LineQuality, values: readonly (number | null)[]): CupOptimization {
  const challenge = previous?.whole.attempts === MAX_LINE_ATTEMPTS
  const whole = challenge ? previous.whole : active
  const sectors = challenge || whole.attempts === MAX_REFERENCE_ATTEMPTS ? active : previous?.sectors
  const quality = previous ? mergeLineQuality(previous.quality, observations) : observations
  const series = challenge ? values.map(value => better(whole.kind === 'drift', lineValue(whole), value)) : values
  const convergence = appendConvergence(previous?.convergence, quality.attempts - observations.attempts, series)
  return { whole, ...(sectors ? { sectors } : {}), quality, convergence }
}

export function optimizedLine(scope: CupLineSearchScope, state: CupOptimization) {
  const winner = state.sectors && lineValue(state.whole) !== state.convergence.values.at(-1) ? state.sectors : state.whole
  return getCupLineBest(scope, winner)
}
