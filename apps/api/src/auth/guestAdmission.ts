import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { readCurrentPartitionItem } from '../infrastructure/partitionSessionFence.js'

const PARTITION = 'guest-admission-v1'
const RECORD_ID = 'global-rate'
const CAPACITY = 20
const INTERVAL_MS = 3_000
const MAX_ATTEMPTS = 8

type AdmissionRecord = { id: typeof RECORD_ID; userId: typeof PARTITION; kind: 'guest-admission'; nextAt: number }
type StoredAdmissionRecord = AdmissionRecord & { _etag: string }
export interface GuestAdmissionStore {
  read(): Promise<{ nextAt: number; etag: string } | null>
  create(nextAt: number): Promise<boolean>
  replace(nextAt: number, etag: string): Promise<boolean>
}

/** A single durable global token bucket: at most 20 immediately, then one every
 * three seconds. Every attempt consumes capacity, including duplicate retries. */
export async function admitGuestRequest(store: GuestAdmissionStore, now = Date.now()): Promise<void> {
  if (!Number.isSafeInteger(now) || now < 0 || !Number.isSafeInteger(now + CAPACITY * INTERVAL_MS))
    throw new Error('Invalid admission time.')
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const current = await store.read()
    if (current && (!Number.isSafeInteger(current.nextAt) || current.nextAt < 0 || !current.etag))
      throw new Error('Invalid guest admission state.')
    const nextAt = Math.max(now, current?.nextAt ?? now)
    if (!Number.isSafeInteger(nextAt + INTERVAL_MS)) throw new Error('Invalid guest admission state.')
    if (nextAt > now + (CAPACITY - 1) * INTERVAL_MS)
      throw new HttpError(HTTP_STATUS.tooManyRequests, 'Guest sign-in is busy. Retry later.')
    const updated = nextAt + INTERVAL_MS
    if (current ? await store.replace(updated, current.etag) : await store.create(updated)) return
  }
  throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Guest sign-in temporarily unavailable.')
}

function record(nextAt: number): AdmissionRecord {
  return { id: RECORD_ID, userId: PARTITION, kind: 'guest-admission', nextAt }
}

/** One persistent row, not a per-request or per-client partition. No TTL or
 * source address is needed. Call before any anonymous acquisition work. */
export function guestAdmissionStore(config: ApiConfig): GuestAdmissionStore {
  const container = cosmosContainer(config, 'players')
  return {
    async read() {
      try {
        const { resource } = await readCurrentPartitionItem<StoredAdmissionRecord>(container, 'userId', PARTITION, RECORD_ID)
        if (!resource) return null
        if (resource.id !== RECORD_ID || resource.userId !== PARTITION || resource.kind !== 'guest-admission' || !resource._etag)
          throw new Error('Invalid guest admission record.')
        return { nextAt: resource.nextAt, etag: resource._etag }
      } catch (error) { if (isNotFoundError(error)) return null; throw error }
    },
    async create(nextAt) {
      try { await withCosmosRetry(() => container.items.create(record(nextAt))); return true }
      catch (error) { if (isConflictError(error)) return false; throw error }
    },
    async replace(nextAt, etag) {
      try {
        await withCosmosRetry(() => container.item(RECORD_ID, PARTITION).replace(record(nextAt),
          { accessCondition: { type: 'IfMatch', condition: etag } }))
        return true
      } catch (error) { if (isPreconditionFailedError(error) || isNotFoundError(error)) return false; throw error }
    },
  }
}
