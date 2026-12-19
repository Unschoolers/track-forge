import { HttpRequest, type InvocationContext } from '@azure/functions'
import { decodeAccountChoiceComparison, type AccountChoice, type AccountChoiceComparison } from '../../../../src/domain/progression/accountChoice.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { getConfig, type ApiConfig } from '../infrastructure/config.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { verifyGoogleIdentity } from './googleIdentity.js'
import { existingRegisteredOwner, linkRegisteredIdentity, replaceRegisteredOwner, resolveRegisteredIdentity, type VerifiedProviderIdentity } from './registeredIdentity.js'
import { requireCurrentClient } from './clientVersion.js'
import { issueSession, revokeSession, sessionPrincipal, sessionStore } from './deviceSessions.js'
import { auditLegacyFootprint } from './legacyFootprintAudit.js'
import { compareAccountOwners, sameComparison } from './accountChoice.js'
import { readGuestIdentity, type StoredGuestIdentity } from './identityStore.js'

const MAX_LINK_BODY_BYTES = 10000
const MAX_GOOGLE_TOKEN_LENGTH = 8192

type LinkRequest = { idToken: string; choice?: AccountChoice; comparison?: AccountChoiceComparison }
type Selection = { owner: string } | { comparison: AccountChoiceComparison }
function parseLinkRequest(body: Record<string, unknown>): LinkRequest {
  if (typeof body.idToken !== 'string' || body.idToken.length > MAX_GOOGLE_TOKEN_LENGTH || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(body.idToken))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Google credential.')
  if (Object.keys(body).length === 1) return { idToken: body.idToken }
  const comparison = decodeAccountChoiceComparison(body.comparison)
  if (Object.keys(body).length !== 3 || !comparison || (body.choice !== 'guest' && body.choice !== 'existing'))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid account selection.')
  return { idToken: body.idToken, choice: body.choice, comparison }
}

function requireChoiceGuest(guest: StoredGuestIdentity | null, subject: string): StoredGuestIdentity {
  if (!guest || guest.state === 'purging' || guest.state === 'archived' ||
      ((guest.state !== 'active' || guest.kind !== 'guest') && guest.linkSubject !== subject))
    throw new HttpError(HTTP_STATUS.conflict, 'Guest account changed. Reconnect.')
  return guest
}

async function selectOwner(config: ApiConfig, guestId: string, identity: VerifiedProviderIdentity, body: LinkRequest, recheck: () => Promise<void>): Promise<Selection> {
  const guest = requireChoiceGuest(await readGuestIdentity(config, guestId), identity.subject)
  const existing = await existingRegisteredOwner(config, identity, guestId)
  if (!existing) {
    if (body.choice) throw new HttpError(HTTP_STATUS.conflict, 'Account selection changed. Restart sign-in.')
    await recheck()
    await linkRegisteredIdentity(config, guestId, identity, async owner => {
      if (await auditLegacyFootprint(config, owner) === 'existing')
        throw new HttpError(HTTP_STATUS.conflict, 'Google identity already belongs to another account.')
    })
    return { owner: guestId }
  }
  return chooseExistingOwner(config, { guest, existing, identity, body, recheck })
}

async function chooseExistingOwner(config: ApiConfig, { guest, existing, identity, body, recheck }: {
  guest: StoredGuestIdentity; existing: string; identity: VerifiedProviderIdentity; body: LinkRequest; recheck: () => Promise<void>
}): Promise<Selection> {
  const guestId = guest.userId
  const completedOrPending = guest.kind === 'registered' || guest.state === 'linking'
  if (completedOrPending && body.choice !== 'guest') throw new HttpError(HTTP_STATUS.conflict, 'Account link already started. Recover the previous link.')
  if (!completedOrPending) await requireAccountNotDeleting(config, existing)
  const comparison = await compareAccountOwners(config, guestId, existing)
  if (!body.choice || !body.comparison || !sameComparison(body.comparison, comparison)) return { comparison }
  await recheck()
  if (body.choice === 'guest') return { owner: await replaceRegisteredOwner(config, identity, guestId, existing) }
  const owner = await resolveRegisteredIdentity(config, identity)
  if (owner !== existing) throw new HttpError(HTTP_STATUS.conflict, 'Existing account changed. Restart sign-in.')
  await requireAccountNotDeleting(config, owner)
  return { owner }
}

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
    const body = parseLinkRequest(await readBody(request, MAX_LINK_BODY_BYTES))
    const proof = new HttpRequest({ method: 'POST', url: request.url, headers: { authorization: `Bearer ${body.idToken}` } })
    const desktop = process.env.TRACKFORGE_GOOGLE_DESKTOP_CLIENT_ID?.trim()
    const identity = await verifyGoogleIdentity(proof, desktop ? [config.googleClientId, desktop] : config.googleClientId)
    const result = await selectOwner(config, principal.userId, identity, body, async () => { await sessionPrincipal(store, bearer) })
    if ('comparison' in result) return response(HTTP_STATUS.conflict, { code: 'account_choice', comparison: result.comparison, error: 'Choose which profile to keep.' }, origin)
    await requireAccountNotDeleting(config, result.owner)
    const session = await issueSession(store, result.owner, Date.now(), 'registered')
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
