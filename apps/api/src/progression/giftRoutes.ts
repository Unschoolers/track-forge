import type { HttpRequest, InvocationContext } from '@azure/functions'
import { gameUser } from '../auth/auth.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { getConfig } from '../infrastructure/config.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { claimGift } from './giftDispatch.js'
import { isGiftHistoryCursor, listGiftHistory, publicGift } from './giftHistory.js'
import { isGiftKey } from './giftReceipt.js'

function giftCursor(request: HttpRequest): string | undefined {
  const query = request.query
  if (query.getAll('v').length !== 1 || query.get('v') !== '1')
    throw new HttpError(HTTP_STATUS.badRequest, 'Gift protocol version 1 is required.')
  query.forEach((_value, name) => {
    if (name !== 'v' && (name !== 'cursor' || request.method !== 'GET'))
      throw new HttpError(HTTP_STATUS.badRequest, 'Invalid gift query.')
  })
  const cursor = query.get('cursor')
  if (query.getAll('cursor').length > 1 || (cursor !== null && !isGiftHistoryCursor(cursor)))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid gift cursor.')
  return cursor ?? undefined
}

async function giftKey(request: HttpRequest): Promise<string> {
  const body = await readBody(request, 1024)
  if (Object.keys(body).length !== 1 || !isGiftKey(body.key))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid gift key.')
  return body.key
}

export async function giftHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (process.env.TRACKFORGE_ENABLED !== 'true')
      return response(HTTP_STATUS.serviceUnavailable, { error: 'Gifts unavailable.' }, origin)
    if (request.method !== 'GET' && request.method !== 'POST')
      throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    const config = getConfig()
    const owner = await gameUser(request, config.googleClientId)
    const cursor = giftCursor(request)
    const now = Date.now()
    if (request.method === 'GET')
      return response(HTTP_STATUS.ok, await listGiftHistory(config, owner, now, cursor, true), origin)
    const record = await claimGift(config, owner, await giftKey(request), now)
    return response(HTTP_STATUS.ok, { gift: publicGift(record, now) }, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Gift request failed', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Gifts unavailable.' }, origin)
  }
}

registerHttp('trackForgeGifts', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/gifts', handler: giftHandler })
