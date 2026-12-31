import type { CupLineWitness } from './mixedLineSearch'
import type { DriverInput } from '@/domain/race/raceState'
import { isLineQuality } from '@/domain/race/lineQuality'
import type { CupLineReport, CupLineStatus } from '@/domain/race/cupLineReport'
import { CUP_SEARCH_BUDGET } from './lineSearch'

function row(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function validConvergence(value: unknown, completed: number) {
  if (!row(value)) return false
  const { lastGainAttempt, recentAttempts, recentGain } = value
  return count(recentAttempts) && recentAttempts <= completed && (recentGain === null || count(recentGain)) &&
    (lastGainAttempt === null || count(lastGainAttempt) && lastGainAttempt <= completed)
}

function report(value: unknown): value is CupLineReport {
  if (!row(value) || value.budget !== CUP_SEARCH_BUDGET || !count(value.completed) || value.completed > value.budget) return false
  return (value.best === null || count(value.best) && value.best > 0) && isLineQuality(value.quality) &&
    value.quality.attempts === value.completed && validConvergence(value.convergence, value.completed)
}

function validRound(value: unknown): value is CupLineStatus {
  if (!row(value)) return false
  const { status, progress } = value
  if (status !== 'complete' && status !== 'failed' && status !== 'running' && status !== 'queued') return false
  if (progress === undefined) return status !== 'complete'
  return report(progress) && (status === 'complete') === (progress.completed === progress.budget)
}

export function optimizationRounds(value: unknown, draftId: string, size: number): readonly CupLineStatus[] {
  if (!row(value) || value.draftId !== draftId || !Array.isArray(value.rounds) ||
    value.rounds.length !== size || !value.rounds.every(validRound)) throw new Error('Unexpected Cup optimization report.')
  return value.rounds
}

function control(input: unknown): input is DriverInput {
  return row(input) && typeof input.steering === 'number' && Math.abs(input.steering) <= 1 &&
    typeof input.throttle === 'number' && input.throttle >= 0 && input.throttle <= 1 && typeof input.braking === 'boolean'
}

function witness(value: unknown): value is CupLineWitness {
  return row(value) && count(value.timeMicros) && value.timeMicros > 0 &&
    (value.driftPoints === undefined || count(value.driftPoints)) &&
    Array.isArray(value.inputs) && value.inputs.length > 0 && value.inputs.every(control)
}

export function lineExport(value: unknown, draftId: string, round: number) {
  if (!row(value) || value.draftId !== draftId || value.round !== round || (value.best !== null && !witness(value.best)))
    throw new Error('Unexpected Cup line export.')
  return value.best
}
