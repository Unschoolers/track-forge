import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS } from '../http/httpStatus.js'

export const VERIFIER_FAILURE_MESSAGES = {
  configuration: 'Verifier configuration invalid.',
  requestSize: 'Verifier request exceeds size limit.',
  timeout: 'Verifier transport timed out.',
  network: 'Verifier transport failed.',
  upstream: 'Verifier upstream HTTP failure.',
  response: 'Verifier response malformed.',
  validation: 'Verifier response validation failed.',
  circuit: 'Verifier circuit open.',
} as const

/** The public message stays stable; the cause contains only fixed diagnostic
 * text and a numeric upstream status, never a raw exception or payload. */
export class VerifierUnavailable extends HttpError {
  constructor(reason: keyof typeof VERIFIER_FAILURE_MESSAGES, remoteStatus?: number) {
    super(HTTP_STATUS.serviceUnavailable, 'Race verification temporarily unavailable.')
    this.cause = Object.assign(new Error(VERIFIER_FAILURE_MESSAGES[reason]), { status: remoteStatus })
  }
}
