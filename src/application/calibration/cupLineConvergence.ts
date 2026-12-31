import { isBoundedInteger, isCheckpointRecord, isTarget } from './lineSearchCheckpoint'

const CONVERGENCE_WINDOW = 32

export interface CupLineConvergence {
  /** First admissible result or most recent strict improvement, using one-based attempts. */
  readonly lastGainAttempt: number | null
  /** Net gain in microseconds (Race) or points (Drift) over the observed window. */
  readonly recentGain: number | null
  readonly recentAttempts: number
}

export interface ConvergenceState {
  readonly lastGainAttempt: number | null
  readonly values: readonly (number | null)[]
}

export function appendConvergence(previous: ConvergenceState | undefined, completed: number,
  candidates: readonly (number | null)[]): ConvergenceState {
  const startingValues = previous?.values ?? [null]
  let lastGainAttempt = previous?.lastGainAttempt ?? null
  let incumbent = startingValues.at(-1) ?? null
  for (const [index, value] of candidates.entries()) {
    if (value !== null && value !== incumbent) lastGainAttempt = completed + index + 1
    incumbent = value
  }
  const values = [...startingValues, ...candidates].slice(-CONVERGENCE_WINDOW - 1)
  return { values, lastGainAttempt }
}

export function summarizeConvergence({ values, lastGainAttempt }: ConvergenceState): CupLineConvergence {
  const start = values[0] ?? null
  const end = values.at(-1) ?? null
  return { lastGainAttempt, recentGain: start === null || end === null ? null : Math.abs(end - start), recentAttempts: values.length - 1 }
}

export function isConvergenceState(value: unknown, attempts: number): value is ConvergenceState {
  if (!isCheckpointRecord(value) || !Array.isArray(value.values) ||
      value.values.length !== Math.min(attempts, CONVERGENCE_WINDOW) + 1 || !value.values.every(isTarget)) return false
  const last = value.values.at(-1)
  if (last === null) return value.lastGainAttempt === null
  return isBoundedInteger(value.lastGainAttempt, attempts) && value.lastGainAttempt > 0
}
