import { HTTP_STATUS } from '../http/httpStatus.js'
import type { HttpRequest } from '@azure/functions'
import { OAuth2Client } from 'google-auth-library'
import { HttpError } from '../http/http.js'
import { requireCurrentClient } from './clientVersion.js'
import { getConfig } from '../infrastructure/config.js'
import { sessionStore, sessionUser } from './deviceSessions.js'
import { resolveAccountKind, type AccountKind } from './identityStore.js'
import { accountDeletionEnabled, requireAccountNotDeleting } from '../account/accountDeletionStore.js'

const google = new OAuth2Client()
const issuers = ['accounts.google.com', 'https://accounts.google.com']

/** Google public certificates are cached by the SDK. Never send the bearer to tokeninfo or log it. */
export async function gameUser(request: HttpRequest, clientId: string, options?: { allowDeletionPending?: boolean }): Promise<string> {
  const token = /^Bearer ([^\s]+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]
  if (token?.startsWith('tf1a.')) {
    if (process.env.TRACKFORGE_SESSIONS_ENABLED !== 'true') throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Device sessions temporarily unavailable.')
    const config = getConfig()
    const userId = await sessionUser(sessionStore(config), token)
    if (!/^[0-9]{1,128}$/.test(userId)) await resolveAccountKind(config, userId)
    if (!options?.allowDeletionPending) {
      requireCurrentClient(request)
      await requireAccountNotDeleting(config, userId)
    }
    return userId
  }
  const userId = await verifyGoogleUser(request, clientId)
  if (!options?.allowDeletionPending) {
    requireCurrentClient(request)
    if (accountDeletionEnabled()) await requireAccountNotDeleting(getConfig(), userId)
  }
  return userId
}

export interface PlayerPrincipal { userId: string; kind: AccountKind }

export async function gamePrincipal(request: HttpRequest, clientId: string, options?: { allowDeletionPending?: boolean }): Promise<PlayerPrincipal> {
  const userId = await gameUser(request, clientId, options)
  if (/^[0-9]{1,128}$/.test(userId)) return { userId, kind: 'registered' }
  return { userId, kind: await resolveAccountKind(getConfig(), userId) }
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
