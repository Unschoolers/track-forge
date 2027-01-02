import { HTTP_STATUS } from '../http/httpStatus.js'
import { RankedProofHttpError } from './rankedProofHttpError.js'

/** Per-process bulkhead. Never queue requests or acquire cloud resources while
 * saturated. Host-level admission and deployment isolation remain separate. */
export class RankedAdmission {
  private active = 0

  constructor(private readonly capacity: number) {
    if (!Number.isSafeInteger(capacity) || capacity < 1) throw new Error('Invalid ranked admission capacity.')
  }

  async run<T>(operation: () => Promise<T>): Promise<T> {
    if (this.active >= this.capacity) {
      throw new RankedProofHttpError(HTTP_STATUS.tooManyRequests, 'Race verification is busy. Retry later.', 'verification-busy')
    }
    this.active++
    try { return await operation() }
    finally { this.active-- }
  }
}

const RANKED_ISSUE_CAPACITY = 2
export const rankedIssueAdmission = new RankedAdmission(RANKED_ISSUE_CAPACITY)
