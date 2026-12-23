import type { HttpRequest, InvocationContext } from '@azure/functions'
import type { GiftProtocolVersion } from '../../../../src/domain/progression/gifting.js'
import { gameUser } from '../auth/auth.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { getConfig } from '../infrastructure/config.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { claimGift } from './giftDispatch.js'
import { isGiftHistoryCursor, listGiftHistory, publicGift } from './giftHistory.js'
import { giftProtocolErrorStatus, giftProtocolVersion } from './giftProtocol.js'
import { isGiftKey } from './giftReceipt.js'
import { supportsLightTrails } from './shopCompatibility.js'

function giftCursor(request: HttpRequest): string | undefined {
  const query = request.query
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
  let version: GiftProtocolVersion = 1
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (process.env.TRACKFORGE_ENABLED !== 'true')
      return response(HTTP_STATUS.serviceUnavailable, { error: 'Gifts unavailable.' }, origin)
    if (request.method !== 'GET' && request.method !== 'POST')
      throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    const config = getConfig()
    const owner = await gameUser(request, config.googleClientId)
    version = giftProtocolVersion(request.query)
    const includeLightTrails = supportsLightTrails(request)
    const cursor = giftCursor(request)
    const now = Date.now()
    if (request.method === 'GET')
      return response(HTTP_STATUS.ok, await listGiftHistory(config, owner, now, cursor,
        version === 1 ? true : { version, includePendingCount: true, includeLightTrails }), origin)
    const key = await giftKey(request)
    const record = version === 1 ? await claimGift(config, owner, key, now) : await claimGift(config, owner, key, now, { version, includeLightTrails })
    return response(HTTP_STATUS.ok, { gift: version === 1 ? publicGift(record, now) : publicGift(record, now, version) }, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(giftProtocolErrorStatus(version, error), { error: error.message }, origin)
    logBackendException(context, 'Gift request failed', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Gifts unavailable.' }, origin)
  }
}

registerHttp('trackForgeGifts', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/gifts', handler: giftHandler })
