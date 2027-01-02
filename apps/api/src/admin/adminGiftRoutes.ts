import { recordAdminAction } from './adminActionHistory.js'
import { isGiftKey } from '../../../../src/domain/progression/gifting.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { getConfig } from '../infrastructure/config.js'
import { HttpError, readBody, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { createAdminRouteHandler } from './adminRoute.js'
import { giftRecipientToken, resolveGiftRecipient, type GiftRecipientLookup } from './adminGiftRecipient.js'
import { giftProtocolVersion } from '../progression/giftProtocol.js'
import { issueGift, revokeGift } from '../progression/giftDispatch.js'
import { isGiftHistoryCursor, listGiftHistory, publicGift } from '../progression/giftHistory.js'

const MAX_BODY_CHARS = 16_384

type GiftAction =
  | { action: 'issue'; recipient: GiftRecipientLookup & { token: string }; gift: unknown }
  | { action: 'revoke'; recipient: GiftRecipientLookup & { token: string }; key: string }
  | { action: 'history'; recipient: GiftRecipientLookup & { token: string }; cursor?: string }

function invalidRequest(): never {
  throw new HttpError(HTTP_STATUS.badRequest, 'Invalid gift request.')
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasOnlyKeys(value: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(value).every(key => keys.includes(key))
}

function parseRecipient(value: unknown): GiftRecipientLookup & { token: string } {
  if (!isObject(value) || !hasOnlyKeys(value, ['mode', 'value', 'token'])) return invalidRequest()
  if ((value.mode !== 'name' && value.mode !== 'id') || typeof value.value !== 'string' ||
    typeof value.token !== 'string' || !/^[a-f0-9]{64}$/.test(value.token)) return invalidRequest()
  return { mode: value.mode, value: value.value, token: value.token }
}

function parseAction(body: Record<string, unknown>): GiftAction {
  const recipient = parseRecipient(body.recipient)
  if (body.action === 'issue' && hasOnlyKeys(body, ['action', 'recipient', 'gift']) && isObject(body.gift))
    return { action: 'issue', recipient, gift: body.gift }
  if (body.action === 'revoke' && hasOnlyKeys(body, ['action', 'recipient', 'key']) &&
    isGiftKey(body.key))
    return { action: 'revoke', recipient, key: body.key }
  if (body.action === 'history' && hasOnlyKeys(body, ['action', 'recipient', 'cursor'])) {
    if (body.cursor === undefined) return { action: 'history', recipient }
    if (isGiftHistoryCursor(body.cursor))
      return { action: 'history', recipient, cursor: body.cursor }
  }
  return invalidRequest()
}

export const adminGiftsHandler = createAdminRouteHandler({
  methods: ['POST'],
  errorMessage: 'Gift service unavailable.',
  handle: async (request, context, origin) => {
    if (process.env.TRACKFORGE_ENABLED !== 'true')
      throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Cloud service temporarily unavailable.')
    const version = giftProtocolVersion(request.query, true)
    const action = parseAction(await readBody(request, MAX_BODY_CHARS))
    const config = getConfig()
    const id = await resolveGiftRecipient(config, action.recipient.mode, action.recipient.value)
    if (!id || giftRecipientToken(id) !== action.recipient.token)
      throw new HttpError(HTTP_STATUS.conflict, 'Recipient changed. Look up the player again.')
    const now = Date.now()
    if (action.action === 'history') {
      const page = version === 1 ? await listGiftHistory(config, id, now, action.cursor)
        : await listGiftHistory(config, id, now, action.cursor, { version })
      return response(HTTP_STATUS.ok, page, origin)
    }
    const protocols: [version?: 2] = version === 1 ? [] : [version]
    const record = action.action === 'issue'
      ? await issueGift(config, id, action.gift, now, ...protocols)
      : await revokeGift(config, id, action.key, now, ...protocols)
    const issued = action.action === 'issue'
    await recordAdminAction(context, issued ? 'gift-issued' : 'gift-revoked', [record.key, id], issued ? record.issuedAt : record.revokedAt)
    return response(HTTP_STATUS.ok, { gift: publicGift(record, now, ...protocols) }, origin)
  },
})

registerHttp('trackForgeAdminGifts', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/gifts', handler: adminGiftsHandler })
