import { randomUUID } from 'node:crypto'
import type { ApiConfig } from './config.js'
import { cosmosContainer } from './cloudCosmos.js'
import { isNotFoundError } from './cosmosErrors.js'

interface ProbeDocument {
  readonly id: string
  readonly userId: string
  readonly kind: 'diagnostic-item'
  readonly value: number
}
interface ProbeStore {
  create(document: ProbeDocument): Promise<void>
  read(id: string, userId: string): Promise<(ProbeDocument & { _etag: string }) | null>
  replace(document: ProbeDocument, etag: string): Promise<void>
  remove(id: string, userId: string): Promise<void>
}

/** Never operates on a Google subject or a progress document. Generated
 * identities are reserved to this diagnostic and cannot be caller supplied. */
export async function exerciseItemLifecycle(store: ProbeStore): Promise<void> {
  const userId = `diagnostic:${randomUUID()}`
  const id = 'item-probe'
  const original: ProbeDocument = { id, userId, kind: 'diagnostic-item', value: 1 }
  function validate(row: (ProbeDocument & { _etag: string }) | null, value: number) {
    if (!row || row.userId !== userId || row.id !== id || row.kind !== original.kind || row.value !== value || !row._etag) {
      throw new Error('Synthetic diagnostic item mismatch.')
    }
    return row
  }
  const failures: unknown[] = []
  try {
    await store.create(original)
    const first = validate(await store.read(id, userId), 1)
    await store.replace({ ...original, value: 2 }, first._etag)
    const second = validate(await store.read(id, userId), 2)
    if (first._etag === second._etag) throw new Error('Synthetic diagnostic ETag did not change.')
  } catch (error) {
    failures.push(error)
  }
  // Even an ambiguous create response may have committed. Always attempt
  // cleanup, preserving both the original error and any cleanup error.
  try {
    try { await store.remove(id, userId) }
    catch (error) { if (!isNotFoundError(error)) throw error }
    if (await store.read(id, userId)) throw new Error('Synthetic diagnostic deletion was not confirmed.')
  } catch (error) {
    failures.push(new Error(`Synthetic diagnostic cleanup failed for ${userId}`, { cause: error }))
  }
  if (failures.length > 1) throw new AggregateError(failures, `Synthetic diagnostic operation and cleanup failed for ${userId}`)
  if (failures.length === 1) throw failures[0]
}

export function itemConnectivityContainers() {
  return ['players', 'tracks', 'records', 'ghosts', ...(process.env.TRACKFORGE_SESSIONS_ENABLED === 'true' ? ['sessions'] : []), ...(process.env.TRACKFORGE_INBOX_ENABLED === 'true' ? ['inbox'] : [])]
}
export async function checkItemConnectivity(config: ApiConfig): Promise<void> {
  const containers = [['players', 'userId'], ['tracks', 'trackId'], ['records', 'leaderboardId'], ['ghosts', 'ghostId']] as const
  const enabled = process.env.TRACKFORGE_SESSIONS_ENABLED === 'true'
  for (const [name, partitionKey] of [...containers, ...(enabled ? [['sessions', 'id']] as const : []), ...(process.env.TRACKFORGE_INBOX_ENABLED === 'true' ? [['inbox', 'userId']] as const : [])]) {
    const container = cosmosContainer(config, name)
    const { resource } = await container.read()
    if (!resource || resource.id !== name || resource.partitionKey?.paths?.length !== 1 || resource.partitionKey.paths[0] !== '/' + partitionKey || ((name === 'sessions' || name === 'inbox') && resource.defaultTtl !== -1)) {
      throw new Error('Unexpected Cosmos container configuration: ' + name)
    }
    const item = (id: string, userId: string) => container.item(partitionKey === 'id' ? userId : id, userId)
    const documentBody = (document: ProbeDocument) => ({ ...document, [partitionKey]: document.userId,
      ...(name === 'sessions' || name === 'inbox' ? { ttl: 600 } : {}) })
    try {
      await exerciseItemLifecycle({
    async create(document) { await container.items.create(documentBody(document)) },
    async read(id, userId) {
      try {
        const { resource } = await item(id, userId).read<ProbeDocument & { _etag: string }>()
        if (resource && partitionKey === 'id' && resource.id !== userId) throw new Error('Synthetic session probe ID mismatch.')
        return resource ? (partitionKey === 'id' ? { ...resource, id } : resource) : null
      } catch (error) { if (isNotFoundError(error)) return null; throw error }
    },
    async replace(document, etag) {
      await item(document.id, document.userId).replace(documentBody(document), {
        accessCondition: { type: 'IfMatch', condition: etag },
      })
    },
    async remove(id, userId) { await item(id, userId).delete() },
      })
    } catch (error) { throw new Error('Cosmos item lifecycle failed for ' + name + ': ' + (error instanceof Error ? error.message : 'Unknown error'), { cause: error }) }
  }
}
