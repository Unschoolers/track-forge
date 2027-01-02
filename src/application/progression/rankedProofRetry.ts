import { CloudHttpError } from './cloudHttp'
import { RankedProofFailure } from './rankedProofFailure'

// Double the window for three early retries, then spread the last three
// across the one to two minute range. The server delay is a separate floor.
const INITIAL_WINDOW_MS = 8_000
const BACKOFF_FACTOR = 2
const SECOND_WINDOW_MS = INITIAL_WINDOW_MS * BACKOFF_FACTOR
const MINUTE_MS = 60_000
const LATE_STEP_MS = 30_000
const WINDOWS_MS = [
  INITIAL_WINDOW_MS, SECOND_WINDOW_MS, SECOND_WINDOW_MS * BACKOFF_FACTOR,
  MINUTE_MS, MINUTE_MS + LATE_STEP_MS, MINUTE_MS + LATE_STEP_MS + LATE_STEP_MS,
] as const
const MIN_DELAY_MS = 1000
const MAX_DELAY_MS = 86_400_000
const MIN_JITTER_FRACTION = 0.25

export function retryableSubmission(error: unknown): boolean {
  if (!(error instanceof CloudHttpError)) return false
  if (error.cause instanceof RankedProofFailure) return error.cause.retryable
  return ['network', 'timeout', 'server', 'throttled', 'invalid-payload'].includes(error.category)
}

export function rankedRetryDelay(error: unknown, index: number): number | undefined {
  const windowMs = WINDOWS_MS[index]
  if (!windowMs || !(error instanceof CloudHttpError) || !retryableSubmission(error)) return undefined
  const minimum = Math.max(MIN_DELAY_MS, (error.retryAt ?? 0) - Date.now())
  // Browsers clamp oversized timeout values to a few milliseconds.
  if (minimum > MAX_DELAY_MS) return undefined
  const fraction = MIN_JITTER_FRACTION + Math.random() * (1 - MIN_JITTER_FRACTION)
  return minimum + Math.round(windowMs * fraction)
}

export function rankedFailureMessage(error: unknown): string {
  if (error instanceof CloudHttpError && error.cause instanceof RankedProofFailure) return error.cause.message
  return error instanceof Error ? error.message : 'Ranked racing is unavailable.'
}
