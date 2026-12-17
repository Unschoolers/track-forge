import { randomUUID } from 'node:crypto'
import type { Container, ItemDefinition, OperationInput } from '@azure/cosmos'
import { isConflictError, isNotFoundError, withCosmosRetry } from './cosmosErrors.js'
import { HTTP_STATUS, isHttpSuccess } from '../http/httpStatus.js'

/** A create/delete pair is committed atomically in the write region. No probe
 * survives. A successful response supplies the partition's new Session token.
 * A create conflict is authoritative evidence that the reserved identity exists. */
export function transientPartitionFence(partitionField: string, partition: string, id: string): OperationInput[] {
  return [{ operationType: 'Create', resourceBody: { id, [partitionField]: partition, kind: 'session-observation', ttl: 60 } },
    { operationType: 'Delete', id }]
}

export async function observePartitionSession(container: Container, partitionField: string, partition: string,
  identity = `session-observation:${randomUUID()}`): Promise<string | undefined> {
  let response: Awaited<ReturnType<Container['items']['batch']>>
  try {
    response = await withCosmosRetry(() => container.items.batch(transientPartitionFence(partitionField, partition, identity), partition))
  } catch (error) {
    if (isConflictError(error)) return
    if (isNotFoundError(error)) throw new Error('Partition observation unavailable.', { cause: error })
    throw error
  }
  const statuses = response.result?.map(item => item.statusCode) ?? []
  if (statuses[0] === HTTP_STATUS.conflict) return
  if (statuses.length !== 2 || !statuses.every(isHttpSuccess)) throw new Error('Partition observation transaction failed.')
  const token = response.headers?.['x-ms-session-token']
  if (typeof token !== 'string' || !token) throw new Error('Partition observation returned no Session token.')
  return token
}

export async function requirePartitionSession(container: Container, partitionField: string, partition: string): Promise<string> {
  const token = await observePartitionSession(container, partitionField, partition)
  if (!token) throw new Error('Partition observation identity conflicted.')
  return token
}

/** Legacy cross-container readers take an explicit scoped observation. Critical
 * decisions still require immutable identities or conditional writes. */
export async function readCurrentPartitionItem<T extends ItemDefinition>(container: Container, field: string, partition: string, id: string) {
  const sessionToken = await requirePartitionSession(container, field, partition)
  return withCosmosRetry(() => container.item(id, partition).read<T>({ sessionToken }))
}
