import { HTTP_STATUS } from '../http/httpStatus.js'
import type { HttpRequest } from '@azure/functions'
import { OAuth2Client } from 'google-auth-library'
import { HttpError } from '../http/http.js'
import { requireCurrentClient } from './clientVersion.js'
import { getConfig } from '../infrastructure/config.js'
import { sessionStore, sessionPrincipal } from './deviceSessions.js'
import { authenticateGuestIdentity, type AccountKind } from './identityStore.js'
import { admitLegacyGoogleSession, reserveLegacyGoogleOwner } from './guestLink.js'
import { accountDeletionEnabled, requireAccountNotDeleting } from '../account/accountDeletionStore.js'

const google = new OAuth2Client()
const issuers = ['accounts.google.com', 'https://accounts.google.com']

export interface PlayerPrincipal { userId: string; kind: AccountKind }

/** Resolve durable identity once and admit authenticated guest activity before handler work. */
export async function gamePrincipal(request: HttpRequest, clientId: string, options?: { allowDeletionPending?: boolean }): Promise<PlayerPrincipal> {
  const token = /^Bearer ([^\s]+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]
  if (token?.startsWith('tf1a.')) {
    if (process.env.TRACKFORGE_SESSIONS_ENABLED !== 'true') throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Device sessions temporarily unavailable.')
    const config = getConfig()
    const issued = await sessionPrincipal(sessionStore(config), token)
    const { userId } = issued
    if (/^[0-9]{1,128}$/.test(userId)) await admitLegacyGoogleSession(config, userId)
    const kind = /^[0-9]{1,128}$/.test(userId) ? 'registered' : await authenticateGuestIdentity(config, userId)
    if (kind !== issued.kind) throw new HttpError(HTTP_STATUS.unauthorized, 'Device session expired or revoked.')
    if (!options?.allowDeletionPending) {
      requireCurrentClient(request)
      await requireAccountNotDeleting(config, userId)
    }
    return { userId, kind }
  }
  const subject = await verifyGoogleUser(request, clientId)
  if (!options?.allowDeletionPending) requireCurrentClient(request)
  const userId = await reserveLegacyGoogleOwner(getConfig(), subject)
  if (!options?.allowDeletionPending) {
    if (accountDeletionEnabled()) await requireAccountNotDeleting(getConfig(), userId)
  }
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

export async function verifyGoogleUser(request: HttpRequest, clientId: string | string[]): Promise<string> {
  const token = /^Bearer ([^\s]+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]
  if (!token || token.startsWith('tf1a.') || token.startsWith('tf1r.') || token.length > 8192 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) {
    throw new HttpError(HTTP_STATUS.unauthorized, 'Google sign-in required.')
  }
  let certificates: Awaited<ReturnType<OAuth2Client['getFederatedSignonCertsAsync']>>
  try {
    certificates = await google.getFederatedSignonCertsAsync()
  } catch {
    throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Google identity verification unavailable.')
  }
  try {
    const ticket = await google.verifySignedJwtWithCertsAsync(token, certificates.certs, clientId, issuers)
    const claims = ticket.getPayload()
    const audiences = typeof clientId === 'string' ? [clientId] : clientId
    if (!claims || !audiences.includes(claims.aud) || !issuers.includes(claims.iss) ||
        !Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000 ||
        typeof claims.sub !== 'string' || !/^[0-9]{1,128}$/.test(claims.sub)) {
      throw new Error('Invalid claims')
    }
    return claims.sub
  } catch {
    throw new HttpError(HTTP_STATUS.unauthorized, 'Invalid Google credential.')
  }
}
