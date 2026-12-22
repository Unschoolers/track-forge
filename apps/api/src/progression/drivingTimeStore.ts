import type { ItemDefinition, OperationInput } from '@azure/cosmos'
import { deletionJobId } from '../account/accountDeletionContract.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { guestActivityFence } from '../auth/guestActivityFence.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { requirePartitionSession, transientPartitionFence } from '../infrastructure/partitionSessionFence.js'
import { writePlayerOwnerBatch } from '../infrastructure/playerOwnerBatch.js'
import { decodeDrivingTime, mergeDrivingTime, type DrivingMinute, type DrivingTime } from './drivingTime.js'

const WRITE_ATTEMPTS = 4
// Cosmos applies this only when container TTL is enabled. The existing players
// container can run without TTL; its account purge still removes this item.
const SECONDS_PER_DAY = 86_400
const DRIVING_TIME_TTL_DAYS = 32
const DRIVING_TIME_TTL_SECONDS = DRIVING_TIME_TTL_DAYS * SECONDS_PER_DAY

async function readItem<T extends ItemDefinition>(config: ApiConfig, userId: string, id: string, sessionToken: string): Promise<T | null> {
  try {
    return (await withCosmosRetry(() => cosmosContainer(config, 'players').item(id, userId).read<T>({ sessionToken }))).resource ?? null
  } catch (error) {
    if (isNotFoundError(error)) return null
    throw error
  }
}

async function requireProfile(config: ApiConfig, userId: string, token: string) {
  const profile = await readItem<{ id: string; userId: string; schemaVersion: number }>(config, userId, 'progress', token)
  if (!profile) throw new HttpError(HTTP_STATUS.conflict, 'Initialize your cloud inventory first.')
  if (profile.id !== 'progress' || profile.userId !== userId || profile.schemaVersion !== 1)
    throw new Error('Invalid player profile.')
}

/** The deletion fence, guest identity and telemetry write share one owner transaction. */
export async function recordDrivingTime(config: ApiConfig, userId: string, input: readonly DrivingMinute[], now: number) {
  for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
    const token = await requirePartitionSession(cosmosContainer(config, 'players'), 'userId', userId)
    await requireProfile(config, userId, token)
    const row = await readItem<DrivingTime & { _etag?: string }>(config, userId, 'driving-time', token)
    if (row && !row._etag) throw new Error('Invalid driving time ETag.')
    const stored = row ? decodeDrivingTime(row, userId, now) : null
    const document = mergeDrivingTime(userId, stored, input, now)
    const fence = await guestActivityFence(config, userId, now)
    const body = { ...document, ttl: DRIVING_TIME_TTL_SECONDS,
      days: document.days.map(day => ({ ...day })), minutes: document.minutes.map(minute => ({ ...minute })) }
    const operation: OperationInput = row
      ? { operationType: 'Replace', id: document.id, ifMatch: row._etag ?? '', resourceBody: body }
      : { operationType: 'Create', resourceBody: body }
    if (await writePlayerOwnerBatch(config, userId, [
      ...transientPartitionFence('userId', userId, deletionJobId), ...fence, operation,
    ])) return
    await requireAccountNotDeleting(config, userId)
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Driving time changed. Retry.')
}
