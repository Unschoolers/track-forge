import { randomUUID } from 'node:crypto'
import type { ApiConfig } from './config.js'
import { cosmosContainer } from './cloudCosmos.js'
import { serviceErrorDetails } from './serviceErrorDetails.js'
import { conditionalBatchDelete } from './conditionalBatchDelete.js'
import { isNotFoundError, isPreconditionFailedError } from './cosmosErrors.js'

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
  conditionalRemove?(id: string, userId: string, etag: string): Promise<boolean>
}

async function verifyConditionalDeletion(store: ProbeStore, id: string, userId: string, previous: string, current: string): Promise<void> {
  if (!store.conditionalRemove) return
  if (await store.conditionalRemove(id, userId, previous))
    throw new Error('Synthetic batch accepted a stale delete ETag.')
  const row = await store.read(id, userId)
  if (row?.id !== id || row.userId !== userId || row.kind !== 'diagnostic-item' || row.value !== 2 || row._etag !== current)
    throw new Error('Synthetic diagnostic item mismatch.')
  if (!await store.conditionalRemove(id, userId, current))
    throw new Error('Synthetic batch rejected the current delete ETag.')
  if (await store.read(id, userId)) throw new Error('Synthetic batch deletion was not confirmed.')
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
    await verifyConditionalDeletion(store, id, userId, first._etag, second._etag)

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

function probeContainers() {
  const sessions = process.env.TRACKFORGE_SESSIONS_ENABLED === 'true'
  return [
    ['players', 'userId'], ['tracks', 'trackId'], ['records', 'leaderboardId'], ['ghosts', 'ghostId'],
    ...(sessions ? [['sessions', 'id']] as const : []), ['inbox', 'userId'], ['cups', 'cupId'],
  ] as const
}

export function itemConnectivityContainers() {
  return probeContainers().map(([name]) => name)
}

export function validCupIndexing(policy: { readonly automatic?: boolean; readonly indexingMode?: string } | undefined): boolean {
  return policy?.automatic === true && policy.indexingMode?.toLowerCase() === 'consistent'
}

function requiresItemTtl(name: string): boolean {
  return name === 'sessions' || name === 'inbox' || name === 'cups'
}

async function conditionalProbeRemove(container: ReturnType<typeof cosmosContainer>, id: string, partition: string, etag: string): Promise<boolean> {
  try {
    const response = await container.items.batch([conditionalBatchDelete(id, etag)], partition)
    const status = response.result?.[0]?.statusCode
    if (status === 412) return false
    if (status === 204 || status === 200) return true
    throw new Error('Synthetic conditional batch returned an unexpected status.')
  } catch (error) {
    if (isPreconditionFailedError(error)) return false
    throw error
  }
}

export class ItemConnectivityFailure extends Error {
  constructor(readonly container: string, readonly stage: string, readonly checks: Readonly<Record<string, unknown>>, cause?: unknown) {
    super('Synthetic Cosmos item probe failed.', { cause })
  }
  diagnostics() {
    return { container: this.container, stage: this.stage, checks: this.checks, ...serviceErrorDetails(this.cause) }
  }
}

const probeFailureReasons = new Set([
  'Synthetic batch accepted a stale delete ETag.', 'Synthetic batch rejected the current delete ETag.',
  'Synthetic diagnostic item mismatch.', 'Synthetic batch deletion was not confirmed.',
  'Synthetic diagnostic ETag did not change.', 'Synthetic conditional batch returned an unexpected status.',
  'Synthetic diagnostic deletion was not confirmed.', 'Synthetic session probe ID mismatch.',
])

function probeFailureReason(error: unknown): string {
  if (error instanceof AggregateError) return 'operationAndCleanupFailed'
  if (error instanceof Error && probeFailureReasons.has(error.message)) return error.message
  return 'inspectCosmosStatus'
}

export async function checkItemConnectivity(config: ApiConfig): Promise<void> {
  for (const [name, partitionKey] of probeContainers()) {
    const container = cosmosContainer(config, name)
    const resource = await container.read().then(result => result.resource, error => {
      throw new ItemConnectivityFailure(name, 'readMetadata', {}, error)
    })
    const checks = {
      containerMatches: resource?.id === name,
      partitionKeyMatches: resource?.partitionKey?.paths?.length === 1 && resource.partitionKey.paths[0] === `/${partitionKey}`,
      ttlMatches: !requiresItemTtl(name) || resource?.defaultTtl === -1,
      actualTtl: resource?.defaultTtl ?? null,
      indexingMatches: name !== 'cups' || validCupIndexing(resource?.indexingPolicy),
    }
    if (!checks.containerMatches || !checks.partitionKeyMatches || !checks.ttlMatches || !checks.indexingMatches)
      throw new ItemConnectivityFailure(name, 'validateMetadata', checks)
    const item = (id: string, userId: string) => container.item(partitionKey === 'id' ? userId : id, userId)
    const documentBody = (document: ProbeDocument) => ({ ...document, [partitionKey]: document.userId,
      ...(requiresItemTtl(name) ? { ttl: 600 } : {}) })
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
    ...((name === 'cups' || name === 'inbox') ? {
      conditionalRemove: (id: string, userId: string, etag: string) => conditionalProbeRemove(container, id, userId, etag),
    } : {}),
      })
    } catch (error) { throw new ItemConnectivityFailure(name, 'itemLifecycle', { reason: probeFailureReason(error) }, error) }
  }
}
