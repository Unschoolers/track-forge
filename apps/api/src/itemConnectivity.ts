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
  const userId = 'diagnostic:' + randomUUID()
  const id = 'item-probe'
  const original: ProbeDocument = { id, userId, kind: 'diagnostic-item', value: 1 }
  function validate(row: (ProbeDocument & { _etag: string }) | null, value: number) {
    if (!row || row.userId !== userId || row.id !== id || row.kind !== original.kind || row.value !== value || !row._etag) {
      throw new Error('Synthetic diagnostic item mismatch.')
    }
    return row
  }
  try {
    await store.create(original)
    const first = validate(await store.read(id, userId), 1)
    await store.replace({ ...original, value: 2 }, first._etag)
    const second = validate(await store.read(id, userId), 2)
    if (first._etag === second._etag) throw new Error('Synthetic diagnostic ETag did not change.')
  } finally {
    // Even an ambiguous create response may have committed. Always attempt
    // cleanup; a cleanup failure must surface rather than report success.
    try { await store.remove(id, userId) }
    catch (error) {
      if (!isNotFoundError(error)) throw new Error('Synthetic diagnostic cleanup failed for ' + userId, { cause: error })
    }
  }
  if (await store.read(id, userId)) throw new Error('Synthetic diagnostic deletion was not confirmed.')
}

export async function checkItemConnectivity(config: ApiConfig): Promise<void> {
  const container = cosmosContainer(config, 'players')
  await exerciseItemLifecycle({
    async create(document) { await container.items.create(document) },
    async read(id, userId) {
      try {
        const { resource } = await container.item(id, userId).read<ProbeDocument & { _etag: string }>()
        return resource ?? null
      } catch (error) { if (isNotFoundError(error)) return null; throw error }
    },
    async replace(document, etag) {
      await container.item(document.id, document.userId).replace(document, {
        accessCondition: { type: 'IfMatch', condition: etag },
      })
    },
    async remove(id, userId) { await container.item(id, userId).delete() },
  })
}
