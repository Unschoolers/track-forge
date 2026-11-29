import type { HttpRequest } from '@azure/functions'
import { HttpError } from './http.js'

/** Preview only: use Google's tokeninfo verifier, with a dedicated audience.
 * Before production replace this with Google's supported local ID-token verifier. */
export async function gameUser(request: HttpRequest, clientId: string): Promise<string> {
  const match = /^Bearer ([^\s]+)$/i.exec(request.headers.get('authorization') ?? '')
  const token = match?.[1]
  if (!token || token.length > 8192) throw new HttpError(401, 'Google sign-in required.')
  let result: Response
  try {
    result = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token), {
      signal: AbortSignal.timeout(8000), cache: 'no-store',
    })
  } catch { throw new HttpError(503, 'Google identity verification unavailable.') }
  if (result.status === 400 || result.status === 401) throw new HttpError(401, 'Invalid Google credential.')
  if (!result.ok) throw new HttpError(503, 'Google identity verification unavailable.')
  const claims = await result.json() as { aud?: string; iss?: string; exp?: string; sub?: string }
  const expires = Number(claims.exp)
  if (claims.aud !== clientId || (claims.iss !== 'accounts.google.com' && claims.iss !== 'https://accounts.google.com') ||
      !Number.isFinite(expires) || expires <= Date.now() / 1000 || typeof claims.sub !== 'string' || !/^[0-9]{1,128}$/.test(claims.sub)) {
    throw new HttpError(401, 'Invalid Google credential.')
  }
  return claims.sub
}
