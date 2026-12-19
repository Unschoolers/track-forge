import { HttpRequest, type InvocationContext } from '@azure/functions'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { getConfig } from '../infrastructure/config.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { verifyGoogleIdentity } from './googleIdentity.js'
import { linkRegisteredIdentity } from './registeredIdentity.js'
import { requireCurrentClient } from './clientVersion.js'
import { issueSession, revokeSession, sessionPrincipal, sessionStore } from './deviceSessions.js'
import { auditLegacyFootprint } from './legacyFootprintAudit.js'

const MAX_LINK_BODY_BYTES = 9000
const MAX_GOOGLE_TOKEN_LENGTH = 8192

/** Linking requires both a live guest session and independent Google proof. */
export async function guestLinkHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    if (process.env.TRACKFORGE_ENABLED !== 'true' || process.env.TRACKFORGE_SESSIONS_ENABLED !== 'true')
      throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Account linking temporarily unavailable.')
    requireCurrentClient(request)
    const bearer = /^Bearer ([^\s]+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]
    if (!bearer) throw new HttpError(HTTP_STATUS.unauthorized, 'Guest session required.')
    const config = getConfig()
    const store = sessionStore(config)
    const principal = await sessionPrincipal(store, bearer)
    if (principal.kind !== 'guest') throw new HttpError(HTTP_STATUS.forbidden, 'Guest session required.')
    await requireAccountNotDeleting(config, principal.userId)
    const body = await readBody(request, MAX_LINK_BODY_BYTES)
    if (Object.keys(body).length !== 1 || typeof body.idToken !== 'string' ||
        body.idToken.length > MAX_GOOGLE_TOKEN_LENGTH || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(body.idToken))
      throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Google credential.')
    const proof = new HttpRequest({ method: 'POST', url: request.url, headers: { authorization: `Bearer ${body.idToken}` } })
    const desktop = process.env.TRACKFORGE_GOOGLE_DESKTOP_CLIENT_ID?.trim()
    const identity = await verifyGoogleIdentity(proof, desktop ? [config.googleClientId, desktop] : config.googleClientId)
    await linkRegisteredIdentity(config, principal.userId, identity, async owner => {
      if (await auditLegacyFootprint(config, owner) === 'existing')
        throw new HttpError(HTTP_STATUS.conflict, 'Google identity already belongs to another account.')
    })
    await sessionPrincipal(store, bearer)
    const session = await issueSession(store, principal.userId, Date.now(), 'registered')
    try { await sessionPrincipal(store, bearer) }
    catch (error) { await revokeSession(store, session.refreshToken); throw error }
    return response(HTTP_STATUS.ok, { ...session, accountKind: 'registered' }, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Guest account linking failed', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Account linking temporarily unavailable.' }, origin)
  }
}

registerHttp('trackForgeGuestLink', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/session/guest/link', handler: guestLinkHandler })
