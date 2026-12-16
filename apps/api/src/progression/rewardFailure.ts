import type { InvocationContext } from '@azure/functions'
import { logOperationFailure } from '../infrastructure/operationFailureTelemetry.js'
import { backendExceptionDetails, backendExceptionRecord } from '../infrastructure/backendException.js'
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

export function rewardFailureDetails(error: unknown) {
  const cause = error instanceof RewardFailure ? error.cause : error
  const stage = error instanceof RewardFailure ? error.stage : 'request'
  const details = backendExceptionDetails(cause)
  return { stage, ...details, reason: cause instanceof Error && details.message === cause.message ? details.message : undefined }
}

export function logRewardFailure(context: InvocationContext, error: unknown): void {
  context.error('Reward synchronization failed', backendExceptionRecord(rewardFailureDetails(error)))
  if (error instanceof RewardFailure) logOperationFailure(context, error.stage, error.cause)
  else logOperationFailure(context, 'request', error)
}
