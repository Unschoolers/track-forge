import type { ApiConfig } from '../infrastructure/config.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { pushDeviceId, PUSH_DEVICE_KIND } from './pushDeviceIdentity.js'

const DAY_MS = 86_400_000
const DEVICE_TTL_DAYS = 30
const MS_PER_SECOND = 1000
const DEVICE_TTL_SECONDS = DEVICE_TTL_DAYS * DAY_MS / MS_PER_SECOND
const MAX_TOKEN_LENGTH = 4096
const MAX_DEVICES_PER_ACCOUNT = 10
const MAX_WRITE_ATTEMPTS = 3
export const PUSH_DEVICE_PAGE_SIZE = 25
const TOKEN = /^[!-~]+$/

export interface PushDeviceInput {
  token: string
  platform: 'android' | 'web'
}
export interface PushDevice extends PushDeviceInput {
  id: string
  userId: string
  kind: typeof PUSH_DEVICE_KIND
  registeredAt: number
  expiresAt: number
  ttl: number
  _etag?: string
}

const container = (config: ApiConfig) => cosmosContainer(config, 'sessions')
const address = (config: ApiConfig, id: string) => container(config).item(id, id)

export function decodePushDevice(body: Record<string, unknown>): PushDeviceInput {
  if (typeof body.token !== 'string' || body.token.length > MAX_TOKEN_LENGTH || !TOKEN.test(body.token) ||
      (body.platform !== 'android' && body.platform !== 'web')) {
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid push device registration.')
  }
  return { token: body.token, platform: body.platform }
}

export async function readPushDevice(config: ApiConfig, id: string): Promise<PushDevice | undefined> {
  try {
    const { resource: row } = await withCosmosRetry(() => address(config, id).read<PushDevice>())
    if (row && (row.kind !== PUSH_DEVICE_KIND || row.id !== id || pushDeviceId(row.token) !== id ||
        !isPlayerId(row.userId) || !row._etag)) throw new Error('Invalid push device record.')
    return row
  } catch (error) { if (isNotFoundError(error)) return undefined; throw error }
}

/** Delete only the exact revision that was read. A device can have changed owner meanwhile. */
export async function removePushDeviceRevision(config: ApiConfig, row: PushDevice): Promise<boolean> {
  if (!row._etag) throw new Error('Missing push device revision.')
  try {
    await withCosmosRetry(() => address(config, row.id).delete({ accessCondition: { type: 'IfMatch', condition: row._etag ?? '' } }))
    return true
  } catch (error) {
    if (isNotFoundError(error)) return true
    if (isPreconditionFailedError(error)) return false
    throw error
  }
}

export async function unregisterPushDevice(config: ApiConfig, userId: string, input: PushDeviceInput): Promise<void> {
  for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt++) {
    const row = await readPushDevice(config, pushDeviceId(input.token))
    if (row?.userId !== userId || await removePushDeviceRevision(config, row)) return
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Push device changed. Please retry.')
}

async function checkDeviceCapacity(config: ApiConfig, userId: string, now: number): Promise<void> {
  const result = await withCosmosRetry(() => container(config).items.query<string>({
    query: 'SELECT TOP 10 VALUE c.id FROM c WHERE c.kind = @kind AND c.userId = @user AND c.expiresAt > @now',
    parameters: [{ name: '@kind', value: PUSH_DEVICE_KIND }, { name: '@user', value: userId }, { name: '@now', value: now }],
  }, { maxItemCount: MAX_DEVICES_PER_ACCOUNT }).fetchAll())
  if (result.resources.length >= MAX_DEVICES_PER_ACCOUNT)
    throw new HttpError(HTTP_STATUS.tooManyRequests, 'Too many registered push devices.')
}

async function writeDevice(config: ApiConfig, row: PushDevice, etag?: string): Promise<boolean> {
  try {
    if (etag) await withCosmosRetry(() => address(config, row.id).replace(row, { accessCondition: { type: 'IfMatch', condition: etag } }))
    else await withCosmosRetry(() => container(config).items.create(row))
    return true
  } catch (error) {
    if (isConflictError(error) || isPreconditionFailedError(error) || isNotFoundError(error)) return false
    throw error
  }
}

/** A single token belongs to the most recently authenticated owner, not to an arbitrary client-supplied player. */
export async function registerPushDevice(config: ApiConfig, userId: string, input: PushDeviceInput, now: number): Promise<void> {
  const id = pushDeviceId(input.token)
  for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt++) {
    const existing = await readPushDevice(config, id)
    const sameOwner = existing?.userId === userId && existing.expiresAt > now
    if (!sameOwner) await checkDeviceCapacity(config, userId, now)
    const row: PushDevice = {
      id, kind: PUSH_DEVICE_KIND, userId, ...input,
      registeredAt: sameOwner ? existing.registeredAt : now,
      expiresAt: now + DEVICE_TTL_SECONDS * MS_PER_SECOND, ttl: DEVICE_TTL_SECONDS,
    }
    if (await writeDevice(config, row, existing?._etag)) {
      await verifyOwnerStillActive(config, userId, input)
      return
    }
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Push device changed. Please retry.')
}

async function verifyOwnerStillActive(config: ApiConfig, userId: string, input: PushDeviceInput): Promise<void> {
  try { await requireAccountNotDeleting(config, userId) }
  catch (error) {
    if (error instanceof HttpError && error.status === HTTP_STATUS.gone)
      await unregisterPushDevice(config, userId, input)
    throw error
  }
}

export interface PushDevicePage { ids: string[]; hasMore: boolean }

export async function listPushDeviceIds(config: ApiConfig, after: string, audienceAt: number, now: number, recipientId?: string): Promise<PushDevicePage> {
  const result = await withCosmosRetry(() => container(config).items.query<string>({
    query: `SELECT TOP 26 VALUE c.id FROM c WHERE c.kind = @kind AND c.id > @after AND c.registeredAt <= @audience AND c.expiresAt > @now${recipientId === undefined ? '' : ' AND c.userId = @recipient'} ORDER BY c.id ASC`,
    parameters: [{ name: '@kind', value: PUSH_DEVICE_KIND }, { name: '@after', value: after },
      { name: '@audience', value: audienceAt }, { name: '@now', value: now },
      ...(recipientId === undefined ? [] : [{ name: '@recipient', value: recipientId }])],
  }, { maxItemCount: PUSH_DEVICE_PAGE_SIZE + 1 }).fetchAll())
  return { ids: result.resources.slice(0, PUSH_DEVICE_PAGE_SIZE), hasMore: result.resources.length > PUSH_DEVICE_PAGE_SIZE }
}

/** The audience scan is not permission to send: recheck current opt-in and the account erasure fence. */
export async function activePushDevice(config: ApiConfig, id: string, audienceAt: number, now: number): Promise<PushDevice | undefined> {
  const row = await readPushDevice(config, id)
  if (!row || row.expiresAt <= now || row.registeredAt > audienceAt) return undefined
  try { await requireAccountNotDeleting(config, row.userId) }
  catch (error) {
    if (error instanceof HttpError && error.status === HTTP_STATUS.gone) return undefined
    throw error
  }
  return row
}
