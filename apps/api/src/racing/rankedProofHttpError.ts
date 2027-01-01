import type { RankedProofFailureReason } from '../../../../src/domain/race/rankedProofFailure.js'
import { HttpError } from '../http/httpError.js'

export class RankedProofHttpError extends HttpError {
  constructor(status: number, message: string, readonly reason: RankedProofFailureReason) {
    super(status, message)
  }
}
