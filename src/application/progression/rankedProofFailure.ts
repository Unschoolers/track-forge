import { isRankedProofFailureReason, rankedProofFailures, type RankedProofFailureReason } from '@/domain/race/rankedProofFailure'

export class RankedProofFailure extends Error {
  constructor(readonly reason: RankedProofFailureReason) {
    super(rankedProofFailures[reason].message)
  }

  get retryable(): boolean { return rankedProofFailures[this.reason].retryable }
}

export async function readRankedProofFailure(response: Response): Promise<Error | undefined> {
  if (!Object.values(rankedProofFailures).some(failure => failure.statuses.includes(response.status))) return undefined
  const body: unknown = await response.json().catch(() => undefined)
  if (!body || typeof body !== 'object' || !('reason' in body) || !isRankedProofFailureReason(body.reason)) return undefined
  return rankedProofFailures[body.reason].statuses.includes(response.status) ? new RankedProofFailure(body.reason) : undefined
}
