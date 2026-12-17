import type { OperationInput } from '@azure/cosmos'
import type { ApiConfig } from '../infrastructure/config.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isConflictError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { HTTP_STATUS, isHttpSuccess } from '../http/httpStatus.js'

const MAX_BATCH_BYTES = 1_950_000

export async function writeCupOwnerBatch(config: ApiConfig, owner: string, operations: OperationInput[]): Promise<boolean> {
  if (Buffer.byteLength(JSON.stringify(operations), 'utf8') > MAX_BATCH_BYTES)
    throw new Error('Cup attempt transaction exceeds storage budget.')
  try {
    const response = await withCosmosRetry(() => cosmosContainer(config, 'players').items.batch(operations, owner))
    const statuses = response.result?.map(item => item.statusCode) ?? []
    if (statuses.length === operations.length && statuses.every(isHttpSuccess)) return true
    if (statuses.some(status => status === HTTP_STATUS.conflict || status === HTTP_STATUS.preconditionFailed)) return false
    throw new Error('Cup attempt transaction failed.')
  } catch (error) {
    if (isConflictError(error) || isPreconditionFailedError(error)) return false
    throw error
  }
}

