import { randomBytes } from 'node:crypto'
import type { ApiConfig } from '../infrastructure/config.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { issueSession, sessionStore } from './deviceSessions.js'
import { guestIdentityId, type GuestIdentity } from './identityStore.js'

/** Internal primitive only. Public creation still requires rate limiting,
 * idempotent request recovery, lifecycle fencing and capability enforcement. */
export async function createGuestSession(config: ApiConfig, now = Date.now()) {
  const userId = `guest_${randomBytes(16).toString('hex')}`
  const identity: GuestIdentity = { id: guestIdentityId, userId, kind: 'guest', state: 'active', lastActiveAt: now }
  await cosmosContainer(config, 'players').items.create(identity)
  const session = await issueSession(sessionStore(config), userId, now)
  return { ...session, kind: 'guest' as const }
}
