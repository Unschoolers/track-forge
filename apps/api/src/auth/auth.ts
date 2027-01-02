import { HTTP_STATUS } from '../http/httpStatus.js'
import type { HttpRequest } from '@azure/functions'
import { HttpError } from '../http/http.js'
import { requirePlayerCapacity } from '../http/requestAdmission.js'
import { requireCurrentClient } from './clientVersion.js'
import { getConfig } from '../infrastructure/config.js'
import { sessionStore, sessionPrincipal } from './deviceSessions.js'
import { authenticateGuestIdentity, type PlayerPrincipal } from './identityStore.js'
import { admitLegacyGoogleSession } from './guestLink.js'
import { verifyGoogleIdentity } from './googleIdentity.js'
import { googleAccountCreationAdmission } from './accountCreationPolicy.js'
import { resolveRegisteredIdentity } from './registeredIdentity.js'
export { verifyGoogleUser } from './googleIdentity.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'

export type { PlayerPrincipal } from './identityStore.js'

async function devicePrincipal(request: HttpRequest, token: string, allowDeletionPending?: boolean): Promise<PlayerPrincipal> {
  if (process.env.TRACKFORGE_SESSIONS_ENABLED !== 'true') throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Device sessions temporarily unavailable.')
  const config = getConfig()
  const issued = await sessionPrincipal(sessionStore(config), token)
  const { userId } = issued
  requirePlayerCapacity(request, userId)
  const legacyGoogle = /^[0-9]{1,128}$/.test(userId)
  if (legacyGoogle) await admitLegacyGoogleSession(config, userId)
  const kind = legacyGoogle ? 'registered' : await authenticateGuestIdentity(config, userId)
  if (kind !== issued.kind) throw new HttpError(HTTP_STATUS.unauthorized, 'Device session expired or revoked.')
  if (!allowDeletionPending) await requireAccountNotDeleting(config, userId)
  return { userId, kind }
}

/** Resolve durable identity once and admit authenticated guest activity before handler work. */
export async function gamePrincipal(request: HttpRequest, clientId: string, options?: { allowDeletionPending?: boolean }): Promise<PlayerPrincipal> {
  if (!options?.allowDeletionPending) requireCurrentClient(request)
  const token = /^Bearer ([^\s]+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]
  if (token?.startsWith('tf1a.')) {
    return devicePrincipal(request, token, options?.allowDeletionPending)
  }
  const identity = await verifyGoogleIdentity(request, clientId)
  const config = getConfig()
  const userId = await resolveRegisteredIdentity(config, identity, googleAccountCreationAdmission(config, request))
  requirePlayerCapacity(request, userId)
  if (!options?.allowDeletionPending) await requireAccountNotDeleting(config, userId)
  return { userId, kind: 'registered' }
}

export async function gameUser(request: HttpRequest, clientId: string, options?: { allowDeletionPending?: boolean }): Promise<string> {
  return (await gamePrincipal(request, clientId, options)).userId
}

export async function registeredGameUser(request: HttpRequest, clientId: string, options?: { allowDeletionPending?: boolean }): Promise<string> {
  const principal = await gamePrincipal(request, clientId, options)
  if (principal.kind !== 'registered') throw new HttpError(HTTP_STATUS.forbidden, 'Registered account required.')
  return principal.userId
}
