import { createHash, timingSafeEqual } from 'node:crypto'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isConflictError } from '../infrastructure/cosmosErrors.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { issueSession, revokeSession, sessionStore } from './deviceSessions.js'
import { guestIdentityId, readGuestIdentity, replaceGuestIdentity, type GuestIdentity, type StoredGuestIdentity } from './identityStore.js'

const RECOVERY_SECRET = /^[A-Za-z0-9_-]{43}$/
const MAX_ATTEMPTS = 3
const GUEST_ID_HEX_CHARS = 32
const forbidden = () => new HttpError(HTTP_STATUS.unauthorized, 'Guest recovery unavailable.')

type RecoveryIdentity = GuestIdentity & { recoveryVerifier: string }
type StoredRecoveryIdentity = StoredGuestIdentity & { recoveryVerifier?: string }
type Session = Awaited<ReturnType<typeof issueSession>>
export interface GuestRecoveryStore {
  create(identity: RecoveryIdentity): Promise<void>
  read(userId: string): Promise<StoredRecoveryIdentity | null>
  activate(identity: RecoveryIdentity, etag: string): Promise<boolean>
  issue(userId: string, now: number): Promise<Session>
  revoke(refreshToken: string, now: number): Promise<void>
}

function digest(domain: string, secret: string): string {
  return createHash('sha256').update(domain).update('\0').update(secret).digest('hex')
}
function sameVerifier(left: string | undefined, right: string): boolean {
  return typeof left === 'string' && /^[a-f0-9]{64}$/.test(left) &&
    timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'))
}

/** The secret must be generated with a CSPRNG and persisted by the client before the request.
 * A 32-byte base64url format is enforced, but entropy cannot be checked by the server. */
export async function recoverGuest(store: GuestRecoveryStore, secret: unknown, expectedUserId: unknown, now = Date.now(), beforeCreate?: (userId: string) => Promise<void>) {
  if (typeof secret !== 'string' || !RECOVERY_SECRET.test(secret) ||
      Buffer.from(secret, 'base64url').toString('base64url') !== secret || !Number.isSafeInteger(now) || now < 0)
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid guest recovery credential.')
  const userId = `guest_${digest('trackforge:guest-owner:v1', secret).slice(0, GUEST_ID_HEX_CHARS)}`
  if (expectedUserId !== userId) throw forbidden()
  const recoveryVerifier = digest('trackforge:guest-recovery:v1', secret)
  const identity: RecoveryIdentity = { id: guestIdentityId, userId, kind: 'guest', state: 'active', lastActiveAt: now, recoveryVerifier }
  if (!await store.read(userId)) {
    await beforeCreate?.(userId)
    try { await store.create(identity) } catch (error) { if (!isConflictError(error)) throw error }
  }
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const current = await store.read(userId)
    if (current?.kind !== 'guest' || current.state !== 'active' || !sameVerifier(current.recoveryVerifier, recoveryVerifier)) throw forbidden()
    const session = await store.issue(userId, now)
    const { _etag, ...row } = current
    try {
      if (await store.activate({ ...row, recoveryVerifier, lastActiveAt: Math.max(row.lastActiveAt, now) }, _etag))
        return { ...session, accountKind: 'guest' as const }
    } catch (error) {
      await store.revoke(session.refreshToken, now)
      throw error
    }
    await store.revoke(session.refreshToken, now)
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Guest account changed. Retry.')
}

/** Recovery persists a verifier and serializes session issuance with identity changes. */
export function guestRecoveryStore(config: ApiConfig): GuestRecoveryStore {
  const sessions = sessionStore(config)
  return {
    async create(identity) { await cosmosContainer(config, 'players').items.create(identity) },
    read: userId => readGuestIdentity(config, userId),
    activate: (identity, etag) => replaceGuestIdentity(config, identity, etag),
    issue: (userId, now) => issueSession(sessions, userId, now, 'guest'),
    revoke: (refreshToken, now) => revokeSession(sessions, refreshToken, now),
  }
}
