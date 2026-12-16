import type { InvocationContext } from '@azure/functions'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { serviceErrorDetails } from './serviceErrorDetails.js'
import type { RewardFailureStage } from '../../../../src/domain/progression/rewardFailure.js'

type FailureStage = RewardFailureStage | 'request' | 'authorization' | 'finish' | 'receipt'

export function operationFailureMarker(stage: FailureStage, error: unknown): string {
  const details = serviceErrorDetails(error)
  const reason = details.status === HTTP_STATUS.tooManyRequests ? 'upstream-throttled'
    : details.errorType === 'TimeoutError' || details.errorType === 'AbortError' ? 'timeout' : 'service-error'
  return `TF_OPERATION_FAILURE_V1 ${stage} ${reason}`
}

/** Only fixed stage/reason tokens; never a player, race ticket, input or error message. */
export function logOperationFailure(context: InvocationContext, stage: FailureStage, error: unknown): void {
  context.error(operationFailureMarker(stage, error))
}
