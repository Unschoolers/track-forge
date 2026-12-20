import type { OperationInput } from '@azure/cosmos'
import type { ApiConfig } from './config.js'
import { cosmosContainer } from './cloudCosmos.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from './cosmosErrors.js'
import { HTTP_STATUS, isHttpSuccess } from '../http/httpStatus.js'

const MAX_BATCH_BYTES = 1_950_000

export function assertPlayerOwnerBatchBudget(operations: readonly OperationInput[]): void {
  if (Buffer.byteLength(JSON.stringify(operations), 'utf8') > MAX_BATCH_BYTES)
    throw new Error('Player owner transaction exceeds storage budget.')
}

export async function writePlayerOwnerBatch(config: ApiConfig, owner: string, operations: OperationInput[]): Promise<boolean> {
  assertPlayerOwnerBatchBudget(operations)
  try {
    const response = await withCosmosRetry(() => cosmosContainer(config, 'players').items.batch(operations, owner))
    const statuses = response.result?.map(item => item.statusCode) ?? []
    if (statuses.length === operations.length && statuses.every(isHttpSuccess)) return true
    if (statuses.some(status => status === HTTP_STATUS.conflict || status === HTTP_STATUS.preconditionFailed || status === HTTP_STATUS.notFound)) return false
    throw new Error('Player owner transaction failed.')
  } catch (error) {
    if (isConflictError(error) || isPreconditionFailedError(error) || isNotFoundError(error)) return false
    throw error
  }
}

