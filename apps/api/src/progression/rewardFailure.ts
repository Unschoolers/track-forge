import type { InvocationContext } from '@azure/functions'
import { logOperationFailure } from '../infrastructure/operationFailureTelemetry.js'
import { serviceErrorDetails } from '../infrastructure/serviceErrorDetails.js'
import type { RewardFailureStage } from '../../../../src/domain/progression/rewardFailure.js'
import { HttpError } from '../http/httpError.js'

export class RewardFailure extends Error {
  constructor(readonly stage: RewardFailureStage, cause: unknown) {
    super('Reward synchronization failed', { cause })
  }
}

export async function rewardStep<T>(stage: RewardFailureStage, operation: () => Promise<T>): Promise<T> {
  try { return await operation() }
  catch (error) {
    if (error instanceof HttpError || error instanceof RewardFailure) throw error
    throw new RewardFailure(stage, error)
  }
}

// Never log the raw stack or a database message. Both can include private data.
const knownReasons = new Set([
  'Invalid Cup result.', 'Invalid Cup standings counts.', 'Invalid podium candidate.',
  'Invalid Cup placement.', 'Invalid collectible outfit ID.', 'Invalid racer card collection.',
  'Invalid vehicle skin state.', 'Invalid reward entitlement.', 'Invalid Track Forge progress document.',
])

export function rewardFailureDetails(error: unknown) {
  const cause = error instanceof RewardFailure ? error.cause : error
  const stage = error instanceof RewardFailure ? error.stage : 'request'
  const details = serviceErrorDetails(cause)
  if (!(cause instanceof Error)) return { stage, ...details }
  const frames = cause.stack?.slice(cause.name.length + 2 + cause.message.length).replaceAll('\\', '/')
  const source = frames?.match(/\n\s+at [^\n]*?\/((?:apps\/api\/src|src\/domain)\/[a-zA-Z0-9_/-]+\.[jt]s:\d+:\d+)\)?(?:\n|$)/)?.[1]
  return { stage, ...details, source, reason: knownReasons.has(cause.message) ? cause.message : undefined }
}

export function logRewardFailure(context: InvocationContext, error: unknown): void {
  context.error('Reward synchronization failed', rewardFailureDetails(error))
  if (error instanceof RewardFailure) logOperationFailure(context, error.stage, error.cause)
  else logOperationFailure(context, 'request', error)
}
