import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { inboxId } from '../../../../src/domain/progression/inbox.js'
import { registeredGameUser } from '../auth/auth.js'
import { getConfig } from '../infrastructure/config.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { claimInboxGift, listInbox, markInboxRead } from './inboxStore.js'

import { notePlayerConnection } from '../auth/playerPresence.js'

function decodeInboxReadQuery(query: HttpRequest['query']) {
  const before = query.get('before') ?? undefined
  if (before !== undefined && !inboxId(before)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid inbox cursor.')
  const unreadOnly = query.get('unreadOnly') === '1'
  if (unreadOnly && before !== undefined) throw new HttpError(HTTP_STATUS.badRequest, 'Unread count does not support pagination.')
  const versionTwo = query.get('v') === '2'
  return { before, unreadOnly, versionTwo, challenges: versionTwo && query.get('challenges') === '1',
    friends: versionTwo && query.get('friends') === '1' }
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
    if (request.method === 'GET') {
      const { before, unreadOnly, versionTwo, challenges, friends } = decodeInboxReadQuery(request.query)
      if (!before) await notePlayerConnection(config, owner, now)
      return response(HTTP_STATUS.ok, await listInbox(config, owner, now, { before, announcements: versionTwo, challenges, friends, unreadOnly }), origin)
    }
    if (request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    const body = await readBody(request, 1024)
    const claim = body.action === 'claim'
    const validAction = claim || body.action === undefined
    if (!inboxId(body.id) || !validAction || Object.keys(body).length !== (claim ? 2 : 1))
      throw new HttpError(HTTP_STATUS.badRequest, 'Invalid message ID.')
    if (claim) {
      const transaction = await claimInboxGift(config, owner, body.id, now)
      return response(HTTP_STATUS.ok, { claimed: true, transaction }, origin)
    }
    await markInboxRead(config, owner, body.id, now)
    return response(HTTP_STATUS.ok, { read: true }, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Inbox unavailable', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Inbox unavailable.' }, origin)
  }
}

registerHttp('trackForgeInbox', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/inbox', handler: inboxHandler })

