import type { HttpRequest } from '@azure/functions'
import { OAuth2Client } from 'google-auth-library'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { VerifiedProviderIdentity } from './registeredIdentity.js'

const google = new OAuth2Client()
const issuers = ['accounts.google.com', 'https://accounts.google.com']

export async function verifyGoogleIdentity(request: HttpRequest, clientId: string | string[]): Promise<VerifiedProviderIdentity> {
  return { provider: 'google', subject: await verifyGoogleUser(request, clientId) }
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
