import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { inboxId, type InboxBadge, type InboxPage } from '../../../../src/domain/progression/inbox.js'
import { registeredGameUser } from '../auth/auth.js'
import { notePlayerConnection } from '../auth/playerPresence.js'
import { getConfig, type ApiConfig } from '../infrastructure/config.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { listPendingGiftCount } from '../progression/giftHistory.js'
import { supportsLightTrails } from '../progression/shopCompatibility.js'
import { claimInboxGift, listInbox, markInboxRead } from './inboxStore.js'

function decodeInboxReadQuery(query: HttpRequest['query']) {
  const before = query.get('before') ?? undefined
  if (before !== undefined && !inboxId(before)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid inbox cursor.')
  const unreadOnly = query.get('unreadOnly') === '1'
  if (unreadOnly && before !== undefined) throw new HttpError(HTTP_STATUS.badRequest, 'Unread count does not support pagination.')
  const versionTwo = query.get('v') === '2'
  const badge = query.get('badge') === '1'
  if (badge && (!unreadOnly || !versionTwo)) throw new HttpError(HTTP_STATUS.badRequest, 'Badge counts require v2 unread-only mode.')
  return { badge, options: { before, unreadOnly, announcements: versionTwo, challenges: versionTwo && query.get('challenges') === '1',
    friends: versionTwo && query.get('friends') === '1' } }
}

function optionalBadgeSource<T>(source: Promise<T>, context: InvocationContext, operation: string): Promise<T | undefined> {
  return source.catch((error: unknown) => {
    // Account access errors apply to the whole response, including any successful count.
    if (error instanceof HttpError && error.status < HTTP_STATUS.internalServerError) throw error
    logBackendException(context, operation, error)
    return undefined
  })
}

async function inboxBadge(
  inbox: Promise<InboxPage>, gifts: Promise<number>, context: InvocationContext,
): Promise<InboxBadge> {
  const [page, pendingGiftCount] = await Promise.all([
    optionalBadgeSource(inbox, context, 'Inbox badge unread count unavailable'),
    optionalBadgeSource(gifts, context, 'Inbox badge pending gift count unavailable'),
  ])
  if (page === undefined && pendingGiftCount === undefined)
    throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Inbox unavailable.')
  return { ...(page ? { unread: page.unread } : {}),
    ...(page?.pendingFriendCount === undefined ? {} : { pendingFriendCount: page.pendingFriendCount }),
    ...(pendingGiftCount === undefined ? {} : { pendingGiftCount }) }
}

async function readInbox(request: HttpRequest, context: InvocationContext, config: ApiConfig, owner: string, now: number) {
  const { badge, options } = decodeInboxReadQuery(request.query)
  const presence = options.before ? undefined : notePlayerConnection(config, owner, now)
  const inbox = Promise.resolve(presence).then(() => listInbox(config, owner, now, options))
  if (!badge) return inbox
  return inboxBadge(inbox, listPendingGiftCount(config, owner, now, { version: 2, includeLightTrails: supportsLightTrails(request) }), context)
}

async function inboxCommand(request: HttpRequest) {
  const body = await readBody(request, 1024)
  const claim = body.action === 'claim'
  const validAction = claim || body.action === undefined
  if (!inboxId(body.id) || !validAction || Object.keys(body).length !== (claim ? 2 : 1))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid message ID.')
  return { id: body.id, claim }
}

export async function inboxHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (process.env.TRACKFORGE_ENABLED !== 'true') return response(HTTP_STATUS.serviceUnavailable, { error: 'Inbox unavailable.' }, origin)
    const config = getConfig()
    const owner = await registeredGameUser(request, config.googleClientId)
    const now = Date.now()
    if (request.method === 'GET')
      return response(HTTP_STATUS.ok, await readInbox(request, context, config, owner, now), origin)
    if (request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    const { id, claim } = await inboxCommand(request)
    if (claim) {
      const transaction = await claimInboxGift(config, owner, id, now)
      return response(HTTP_STATUS.ok, { claimed: true, transaction }, origin)
    }
    await markInboxRead(config, owner, id, now)
    return response(HTTP_STATUS.ok, { read: true }, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Inbox unavailable', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Inbox unavailable.' }, origin)
  }
}

registerHttp('trackForgeInbox', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/inbox', handler: inboxHandler })

