import type { ApiConfig } from './config.js'
import { cosmosContainer } from './cloudCosmos.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from './cosmosErrors.js'
import { HttpError } from './httpError.js'
import { cupWeekPartition } from './historicalCupManifest.js'
import { decodeCupLifecycle, newCupLifecycle, type CupLifecycle } from '../../../src/domain/race/cupLifecycle.js'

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
type Stored = { readonly state: CupLifecycle; readonly etag: string }

function row(week: number, state: CupLifecycle): LifecycleRow {
  return { id: ID, userId: cupWeekPartition(week), kind: KIND, schemaVersion: 1, ttl: -1, state }
}

export async function readCupLifecycle(config: ApiConfig, week: number): Promise<Stored | undefined> {
  newCupLifecycle(week) // Validate the partition before reading.
  const partition = cupWeekPartition(week)
  const item = cosmosContainer(config, 'inbox').item(ID, partition)
  let raw: (LifecycleRow & { _etag?: string }) | undefined
  try {
    const result = await withCosmosRetry(() => item.read<LifecycleRow & { _etag?: string }>())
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

/** CAS the single lifecycle record. All participating callers must share the
 * same nominal-week partition and hold reservations until writes are resolved.
 * No public mutation route may invoke this until all writers are integrated. */
export async function changeCupLifecycle(config: ApiConfig, week: number, change: Change): Promise<CupLifecycle> {
  const container = cosmosContainer(config, 'inbox')
  for (let attempt = 0; attempt < 5; attempt++) {
    const previous = await readCupLifecycle(config, week)
    const current = previous?.state ?? newCupLifecycle(week)
    const next = change(current)
    if (!next) throw new HttpError(409, 'Cup lifecycle changed or a write is in progress. Refresh and retry.')
    if (next.week !== week || !decodeCupLifecycle(next)) throw new Error('Invalid Cup lifecycle change.')
    if (next === current) return current
    try {
      const document = row(week, next)
      if (previous) {
        const item = container.item(ID, document.userId)
        await withCosmosRetry(() => item.replace(document, { accessCondition: { type: 'IfMatch', condition: previous.etag } }))
      } else await withCosmosRetry(() => container.items.create(document))
      return next
    } catch (error) {
      if (!isConflictError(error) && !isPreconditionFailedError(error)) throw error
    }
  }
  throw new HttpError(409, 'Cup lifecycle is busy. Refresh and retry.')
}
