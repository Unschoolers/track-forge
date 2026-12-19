import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { readCurrentPartitionItem } from '../infrastructure/partitionSessionFence.js'
import { GUEST_RETENTION_AGE_MS } from '../../../../src/domain/progression/guestRetention.js'
import { runGuestCleanupPage, type GuestCleanupRepository } from './guestCleanup.js'

const PARTITION = 'guest-cleanup-cursor-v1'
const ID = 'scan'
const MAX_PAGES = 10_000
const MAX_TOKEN_LENGTH = 65_536

type Cursor = { id: typeof ID; userId: typeof PARTITION; kind: 'guest-cleanup-cursor'; scanStartedAt: number; pages: number; continuation: string }
type StoredCursor = Cursor & { _etag: string }
export interface GuestCleanupCursorStore {
  read(): Promise<StoredCursor | null>
  create(cursor: Cursor): Promise<boolean>
  replace(cursor: Cursor, etag: string): Promise<boolean>
  remove(etag: string): Promise<boolean>
}

/** A page is replayed after a crash or lost CAS; candidate claims are conditional.
 * The saved start time keeps the Cosmos query and its continuation stable. */
export async function runGuestCleanupScanPage(repository: GuestCleanupRepository, cursorStore: GuestCleanupCursorStore, now: number): Promise<void> {
  if (!Number.isSafeInteger(now) || now < GUEST_RETENTION_AGE_MS) throw new Error('Invalid guest cleanup time.')
  const previous = await cursorStore.read()
  if (previous && (previous.scanStartedAt > now || previous.pages >= MAX_PAGES)) throw new Error('Guest cleanup cursor requires investigation.')
  const scanStartedAt = previous?.scanStartedAt ?? now
  const result = await runGuestCleanupPage(repository, { now: scanStartedAt, dryRun: false,
    ...(previous ? { continuation: previous.continuation } : {}) })
  if (!result.continuation) {
    if (previous) await cursorStore.remove(previous._etag)
    return
  }
  if (result.continuation.length > MAX_TOKEN_LENGTH) throw new Error('Guest cleanup continuation is too large.')
  const cursor: Cursor = { id: ID, userId: PARTITION, kind: 'guest-cleanup-cursor', scanStartedAt,
    pages: (previous?.pages ?? 0) + 1, continuation: result.continuation }
  if (previous) await cursorStore.replace(cursor, previous._etag)
  else await cursorStore.create(cursor)
}

function validCursor(value: StoredCursor): boolean {
  return value.id === ID && value.userId === PARTITION && value.kind === 'guest-cleanup-cursor' &&
    Number.isSafeInteger(value.scanStartedAt) && value.scanStartedAt >= GUEST_RETENTION_AGE_MS &&
    Number.isSafeInteger(value.pages) && value.pages > 0 && value.pages <= MAX_PAGES &&
    typeof value.continuation === 'string' && value.continuation.length > 0 && value.continuation.length <= MAX_TOKEN_LENGTH &&
    typeof value._etag === 'string' && value._etag.length > 0
}

/** One reserved player partition and an ETag protect the scan cursor. */
export function guestCleanupCursorStore(config: ApiConfig): GuestCleanupCursorStore {
  const container = cosmosContainer(config, 'players')
  return {
    async read() {
      try {
        const { resource } = await readCurrentPartitionItem<StoredCursor>(container, 'userId', PARTITION, ID)
        if (!resource) return null
        if (!validCursor(resource)) throw new Error('Invalid guest cleanup cursor.')
        return resource
      } catch (error) {
        if (!isNotFoundError(error)) throw error
        const { resource } = await withCosmosRetry(() => container.read())
        if (!resource) throw new Error('Guest cleanup cursor container unavailable.')
        return null
      }
    },
    async create(cursor) {
      try { await withCosmosRetry(() => container.items.create(cursor)); return true }
      catch (error) { if (isConflictError(error)) return false; throw error }
    },
    async replace(cursor, etag) {
      try { await withCosmosRetry(() => container.item(ID, PARTITION).replace(cursor, { accessCondition: { type: 'IfMatch', condition: etag } })); return true }
      catch (error) { if (isNotFoundError(error) || isPreconditionFailedError(error)) return false; throw error }
    },
    async remove(etag) {
      try { await withCosmosRetry(() => container.item(ID, PARTITION).delete({ accessCondition: { type: 'IfMatch', condition: etag } })); return true }
      catch (error) { if (isNotFoundError(error) || isPreconditionFailedError(error)) return false; throw error }
    },
  }
}
