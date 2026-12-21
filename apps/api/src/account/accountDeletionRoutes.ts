import { registerHttp, registerTimer } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { randomBytes } from 'node:crypto'
import type { HttpRequest, InvocationContext, Timer } from '@azure/functions'
import { gamePrincipal, type PlayerPrincipal } from '../auth/auth.js'
import { getConfig, type ApiConfig } from '../infrastructure/config.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { deletionPage, parseDeletionRequest } from './accountDeletionContract.js'
import { accountDeletionEnabled, checkpointAccountDeletion, finishAccountDeletion, readyAccountDeletions, requestAccountDeletion, retryAccountDeletion } from './accountDeletionStore.js'
import { purgeAccountData } from './accountPurge.js'
import { readGuestIdentity } from '../auth/identityStore.js'
import { verifyGoogleIdentity } from '../auth/googleIdentity.js'
import { googleAccountCreationAdmission } from '../auth/accountCreationPolicy.js'
import { resolveRegisteredIdentity } from '../auth/registeredIdentity.js'
import { claimGuestDeletion, claimLinkedDeletion } from './guestCleanupStore.js'

function websiteOrigin(): string | undefined {
  const value = process.env.TRACKFORGE_ACCOUNT_DELETION_WEB_ORIGIN
  if (!value) return undefined
  const url = new URL(value)
  if (url.protocol !== 'https:' || value !== url.origin) throw new Error('Invalid account deletion web origin.')
  return url.origin
}

export async function accountDeletionHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    if (!accountDeletionEnabled()) return response(HTTP_STATUS.serviceUnavailable, { error: 'Account deletion temporarily unavailable.' })
    const web = websiteOrigin()
    const isWeb = Boolean(web && request.headers.get('origin') === web)
    origin = isWeb ? web : allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    const config = getConfig()
    if (request.method === 'GET') {
      if (!web) return response(HTTP_STATUS.serviceUnavailable, { error: 'The public account deletion page is not configured.' })
      const nonce = randomBytes(18).toString('base64url')
      const body = deletionPage(config.googleClientId, nonce)
      return { status: 200, body, headers: {
        'Cache-Control': 'no-store', 'Content-Type': 'text/html; charset=utf-8',
        'Referrer-Policy': 'strict-origin-when-cross-origin', 'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; " +
          "script-src 'nonce-" + nonce + "' https://accounts.google.com/gsi/client; " +
          "style-src 'nonce-" + nonce + "' https://accounts.google.com/gsi/style; " +
          "frame-src https://accounts.google.com/gsi/; connect-src 'self' https://accounts.google.com/gsi/;",
      } }
    }
    if (request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    const principal = isWeb
      ? await publicDeletionPrincipal(request, config)
      : await gamePrincipal(request, config.googleClientId, { allowDeletionPending: true })
    if (!parseDeletionRequest(await readBody(request, 256))) throw new HttpError(HTTP_STATUS.badRequest, 'Explicit account deletion confirmation required.')
    await requestOwnerDeletion(config, principal)
    return response(HTTP_STATUS.accepted, { accepted: true }, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Track Forge account deletion request failed', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Account deletion temporarily unavailable.' }, origin)
  }
}

async function publicDeletionPrincipal(request: HttpRequest, config: ApiConfig): Promise<PlayerPrincipal> {
  if (/^Bearer tf1a\./i.test(request.headers.get('authorization') ?? '')) {
    const principal = await gamePrincipal(request, config.googleClientId, { allowDeletionPending: true })
    if (principal.kind !== 'registered') throw new HttpError(HTTP_STATUS.forbidden, 'Registered account required.')
    return principal
  }
  const userId = await resolveRegisteredIdentity(config, await verifyGoogleIdentity(request, config.googleClientId),
    googleAccountCreationAdmission(config, request))
  return { userId, kind: 'registered' }
}

async function requestOwnerDeletion(config: ApiConfig, principal: PlayerPrincipal): Promise<void> {
  const { userId } = principal
  if (principal.kind === 'guest') {
    const identity = await readGuestIdentity(config, userId)
    const now = Date.now()
    if (identity?.kind !== 'guest' || identity.state !== 'active' ||
        !await claimGuestDeletion(config, { ...identity, kind: 'guest', state: 'active' }, now, now))
      throw new HttpError(HTTP_STATUS.conflict, 'Account changed while requesting deletion. Retry.')
  } else if (userId.startsWith('guest_')) {
    const identity = await readGuestIdentity(config, userId)
    if (!identity || !await claimLinkedDeletion(config, identity, Date.now()))
      throw new HttpError(HTTP_STATUS.conflict, 'Account changed while requesting deletion. Retry.')
  } else await requestAccountDeletion(config, userId)
}

export async function processAccountDeletions(_timer: Timer, context: InvocationContext) {
  if (!accountDeletionEnabled()) return
  const config = getConfig()
  for (const job of await readyAccountDeletions(config, Date.now())) {
    try {
      // Review any late-committed writes on the release pass as well. The
      // request's write fence remains in place until both sweeps succeed.
      const checkpoint = await purgeAccountData(config, job.userId, job.checkpoint)
      const now = Date.now()
      if (checkpoint) await checkpointAccountDeletion(config, job, checkpoint, now)
      else await finishAccountDeletion(config, job, now)
    } catch (error) {
      logBackendException(context, 'Track Forge account deletion processing failed', error)
      try { await retryAccountDeletion(config, job, Date.now()) }
      catch { context.error('Track Forge account deletion retry could not be scheduled') }
    }
  }
}
registerHttp('trackForgeAccountDeletion', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/account-deletion', handler: accountDeletionHandler })
registerTimer('trackForgeAccountDeletionSweep', { schedule: '0 */5 * * * *', handler: processAccountDeletions })
