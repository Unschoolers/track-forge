import type { OperationInput } from '@azure/cosmos'
import type { ApiConfig } from '../infrastructure/config.js'
import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { readGuestIdentity } from './identityStore.js'

/** Include this operation in the same player-partition transaction as the
 * mutation. A purge or link that changes the identity ETag defeats the batch. */
export async function guestActivityFence(config: ApiConfig, userId: string, activityAt?: number): Promise<OperationInput[]> {
  if (!isPlayerId(userId)) throw new HttpError(HTTP_STATUS.unauthorized, 'Invalid account identity.')
  if (/^[0-9]{1,128}$/.test(userId)) return []
  if (activityAt !== undefined && (!Number.isSafeInteger(activityAt) || activityAt < 0)) throw new Error('Invalid activity time.')
  const identity = await readGuestIdentity(config, userId)
  if (!identity || identity.state !== 'active') throw new HttpError(HTTP_STATUS.unauthorized, 'Account identity unavailable.')
  if (identity.kind === 'registered') return []
  return [{ operationType: 'Patch', id: identity.id, ifMatch: identity._etag, resourceBody: {
    condition: 'FROM c WHERE c.kind = "guest" AND c.state = "active"',
    operations: [{ op: 'set', path: '/lastActiveAt', value: Math.max(identity.lastActiveAt, activityAt ?? identity.lastActiveAt) }],
  } }]
}
