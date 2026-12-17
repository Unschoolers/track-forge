import { HTTP_STATUS } from '../http/httpStatus.js'
import type { OperationInput } from '@azure/cosmos'
import type { ApiConfig } from '../infrastructure/config.js'
import { requirePartitionSession } from '../infrastructure/partitionSessionFence.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { HttpError } from '../http/httpError.js'
import { cupWeekPartition, type HistoricalCupManifest } from './historicalCupManifest.js'
import { requireLegacyCupCompetition, usesCupPartition } from './cupStorageLocation.js'
import { createCupRepository } from './cupPartitionRepository.js'
import { readPartitionedCupGate } from './cupPartitionSchedule.js'
import { commitCupFinalization, decodeCupLifecycle, newCupLifecycle, type CupLifecycle } from '../../../../src/domain/race/cupLifecycle.js'

import { sameCupClosingIdentity, type CupClosingIdentity } from '../../../../src/domain/race/cupProofReservation.js'

const ID = 'lifecycle-v1'
const KIND = 'weekly-cup-lifecycle'
interface LifecycleRow {
  readonly id: typeof ID
  readonly userId: string
  readonly kind: typeof KIND
  readonly schemaVersion: 1
  readonly ttl: -1
  readonly state: CupLifecycle
}
export type StoredCupLifecycle = { readonly state: CupLifecycle; readonly etag: string }

function row(week: number, state: CupLifecycle): LifecycleRow {
  return { id: ID, userId: cupWeekPartition(week), kind: KIND, schemaVersion: 1, ttl: -1, state }
}

export async function readCupLifecycle(config: ApiConfig, week: number, observation?: 'current'): Promise<StoredCupLifecycle | undefined> {
  if (usesCupPartition(week)) {
    if (observation) throw new HttpError(HTTP_STATUS.conflict, 'Use the partitioned Cup transaction path.')
    const gate = await readPartitionedCupGate(createCupRepository(config, week), week)
    return gate ? { state: gate.document.state, etag: gate.etag } : undefined
  }
  return readLegacyCupLifecycle(config, week, observation)
}

/** The reset migration must inspect actual legacy data even after cutover. */
export async function readLegacyCupLifecycle(config: ApiConfig, week: number, observation?: 'current'): Promise<StoredCupLifecycle | undefined> {
  newCupLifecycle(week) // Validate the partition before reading.
  const partition = cupWeekPartition(week)
  const container = cosmosContainer(config, 'inbox')
  const item = container.item(ID, partition)
  let raw: (LifecycleRow & { _etag?: string }) | undefined
  try {
    const sessionToken = observation ? await requirePartitionSession(container, 'userId', partition) : undefined
    const result = await withCosmosRetry(() => item.read<LifecycleRow & { _etag?: string }>(sessionToken ? { sessionToken } : undefined))
    if (result.statusCode === 404 && result.resource === undefined) return
    raw = result.resource
  } catch (error) {
    if (isNotFoundError(error)) return
    throw error
  }
  const state = decodeCupLifecycle(raw?.state)
  if (!raw || raw.id !== ID || raw.userId !== partition || raw.kind !== KIND ||
      raw.schemaVersion !== 1 || raw.ttl !== -1 || typeof raw._etag !== 'string' || !raw._etag ||
      !state || state.week !== week) throw new Error('Invalid stored Cup lifecycle.')
  return { state, etag: raw._etag }
}

type Change = (state: CupLifecycle) => CupLifecycle | undefined
type CheckedChange = (state: CupLifecycle) => Promise<CupLifecycle | undefined>

/** CAS the single lifecycle record. All participating callers must share the
 * same nominal-week partition and hold reservations until writes are resolved.
 * No public mutation route may invoke this until all writers are integrated. */
async function writeLifecycle(container: ReturnType<typeof cosmosContainer>, week: number, next: CupLifecycle, previous: StoredCupLifecycle | undefined, checked = false) {
  const document = row(week, next)
  if (previous) {
    const item = container.item(ID, document.userId)
    const write = () => item.replace(document, { accessCondition: { type: 'IfMatch', condition: previous.etag } })
    if (checked) await write()
    else await withCosmosRetry(write)
  } else if (checked) await container.items.create(document)
  else await withCosmosRetry(() => container.items.create(document))
}

export function changeCupLifecycle(config: ApiConfig, week: number, change: Change): Promise<CupLifecycle> {
  return changeLifecycle(config, week, change)
}

/** Read cross-partition evidence after observing the gate ETag on every CAS attempt. */
export function changeCupLifecycleChecked(config: ApiConfig, week: number, change: CheckedChange): Promise<CupLifecycle> {
  return changeLifecycle(config, week, change, 'current')
}

async function changeLifecycle(config: ApiConfig, week: number, change: Change | CheckedChange, observation?: 'current'): Promise<CupLifecycle> {
  requireLegacyCupCompetition(week)
  const container = cosmosContainer(config, 'inbox')
  for (let attempt = 0; attempt < 5; attempt++) {
    const previous = await readCupLifecycle(config, week, observation)
    const current = previous?.state ?? newCupLifecycle(week)
    const next = await change(current)
    if (!next) throw new HttpError(HTTP_STATUS.conflict, 'Cup lifecycle changed or a write is in progress. Refresh and retry.')
    if (next.week !== week || !decodeCupLifecycle(next)) throw new Error('Invalid Cup lifecycle change.')
    if (next === current) return current
    try {
      await writeLifecycle(container, week, next, previous, observation === 'current')
      return next
    } catch (error) {
      if (!isConflictError(error) && !isPreconditionFailedError(error)) throw error
    }
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Cup lifecycle is busy. Refresh and retry.')
}

// Cosmos's transaction input expects recursive JSON rather than domain interfaces.
type BatchDocument = Extract<OperationInput, { operationType: 'Create' }>['resourceBody']
function batchDocument(value: LifecycleRow | HistoricalCupManifest): BatchDocument {
  return JSON.parse(JSON.stringify(value)) as BatchDocument
}

function successfulClosureBatch(statuses: readonly number[], expected: number): boolean {
  if (statuses.length === expected && statuses.every(code => code >= 200 && code < 300)) return true
  if (!statuses.some(code => code === 409 || code === 412 || code === 404)) throw new Error('Cup closure transaction failed.')
  return false
}

/** Commit the validated state only if no score/schedule writer has touched the
 * observed gate. A bundled manifest and the closure become visible together.
 * A single partition transaction has no intermediate exclusive lock to recover. */
export async function commitCupLifecycleSnapshot(config: ApiConfig, observed: StoredCupLifecycle | undefined,
  state: CupLifecycle, legacy?: HistoricalCupManifest): Promise<void> {
  requireLegacyCupCompetition(state.week)
  if (!state.committed || !decodeCupLifecycle(state) || (legacy && legacy.snapshot.week !== state.week))
    throw new Error('Invalid Cup closure transaction.')
  const document = row(state.week, state)
  const operation = observed ? { operationType: 'Replace' as const, id: ID, ifMatch: observed.etag, resourceBody: batchDocument(document) } :
    { operationType: 'Create' as const, resourceBody: batchDocument(document) }
  const operations = legacy ? [operation, { operationType: 'Create' as const, resourceBody: batchDocument(legacy) }] : [operation]
  try {
    const result = await withCosmosRetry(() => cosmosContainer(config, 'inbox').items.batch(operations, document.userId))
    if (successfulClosureBatch(result.result?.map(item => item.statusCode) ?? [], operations.length)) return
  } catch (error) {
    // A lost acknowledgement can leave a successful committed transaction.
    const saved = await readCupLifecycle(config, state.week, 'current')
    if (saved?.state.committed?.token === state.committed.token) return
    if (!isConflictError(error) && !isPreconditionFailedError(error) && !isNotFoundError(error)) throw error
  }
  const saved = await readCupLifecycle(config, state.week, 'current')
  if (saved?.state.committed?.token === state.committed.token) return
  throw new HttpError(HTTP_STATUS.conflict, 'Cup changed while closing. Refresh and confirm again.')
}

/** Only an observed, closed admission gate may publish a final distribution.
 * Never recompute on an ETag conflict using the earlier standings query. */
export async function commitCupFinalizationSnapshot(config: ApiConfig, observed: StoredCupLifecycle,
  identity: CupClosingIdentity, frozenTimes: readonly number[]): Promise<readonly number[]> {
  requireLegacyCupCompetition(identity.week)
  const next = commitCupFinalization(observed.state, identity, frozenTimes)
  if (!next || !decodeCupLifecycle(next)) throw new HttpError(HTTP_STATUS.conflict, 'Cup proofs or writes are still pending.')
  const existing = matchingFinalTimes(observed.state, identity)
  if (next === observed.state && existing !== undefined) return existing
  try {
    await writeLifecycle(cosmosContainer(config, 'inbox'), identity.week, next, observed)
    return frozenTimes
  } catch (error) {
    const saved = matchingFinalTimes((await readCupLifecycle(config, identity.week, 'current'))?.state, identity)
    if (saved !== undefined) return saved
    if (!isConflictError(error) && !isPreconditionFailedError(error)) throw error
    throw new HttpError(HTTP_STATUS.conflict, 'Cup changed while finalizing. Retry with fresh standings.')
  }
}


function matchingFinalTimes(state: CupLifecycle | undefined, identity: CupClosingIdentity): readonly number[] | undefined {
  if (state?.finalization && sameCupClosingIdentity(state.finalization, identity)) return state.finalization.frozenTimes
  if (state?.committed && sameCupClosingIdentity(state.committed.plan.previous, identity)) return state.committed.frozenTimes
}
