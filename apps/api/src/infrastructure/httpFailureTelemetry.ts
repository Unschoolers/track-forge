import type { InvocationContext } from '@azure/functions'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { logBackendException } from './backendException.js'

export function logHttpHandlerFailure(context: InvocationContext, operation: string, error: unknown): void {
  if (!(error instanceof HttpError) || (error.status === HTTP_STATUS.serviceUnavailable && error.cause !== undefined))
    logBackendException(context, operation, error)
}

/** Only optional presentation fields may use this handler. Report one incident
 * per response even when several profile reads fail in the same batch. */
export function profileReadFailure(context: InvocationContext, operation: 'Cup leaderboard avatar unavailable.' | 'Friend profile details unavailable.') {
  let reported = false
  return (cause: unknown): undefined => {
    if (!reported) {
      reported = true
      logBackendException(context, operation, new Error(operation, { cause }))
    }
    return undefined
  }
}
