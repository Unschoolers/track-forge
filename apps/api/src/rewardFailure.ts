import type { RewardFailureStage } from '../../../src/domain/progression/rewardFailure.js'
import { HttpError } from './httpError.js'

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
