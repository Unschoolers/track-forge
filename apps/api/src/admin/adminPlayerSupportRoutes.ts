import { billingMode } from '../billing/environment.js'
import { recentOrders } from '../billing/adminOrders.js'
import { getConfig, type ApiConfig } from '../infrastructure/config.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError, readBody, response } from '../http/http.js'
import { listRewardProvenance, type RewardProvenanceFilter } from '../progression/rewardProvenanceQuery.js'
import { FORGE_PASS } from '../../../../src/domain/progression/winterEdition.js'
import { digest } from '../tracks/trackBackup.js'
import { createAdminRouteHandler } from './adminRoute.js'
import { requireSupportRecipient } from './adminSupportRecipient.js'
import { recordedBuilds } from './races/raceRecordSources.js'

const MAX_REWARD_PAGES = 4
const MAX_BODY_CHARS = 1024
const BASE_FIELDS = ['action', 'mode', 'value', 'binding']

function invalid(): never {
  throw new HttpError(HTTP_STATUS.badRequest, 'Invalid player support request.')
}

function rewardFilters(body: Record<string, unknown>): Omit<RewardProvenanceFilter, 'userId'> {
  const { includeTest, seasonId } = body
  if (typeof includeTest !== 'boolean' || (seasonId !== undefined && seasonId !== FORGE_PASS.id)) invalid()
  return { version: 2, includeTest, ...(seasonId === undefined ? {} : { seasonId }) }
}

function pageNumber(value: unknown) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_REWARD_PAGES) invalid()
  return value
}

async function rewardHistory(config: ApiConfig, body: Record<string, unknown>, userId: string) {
  const target = pageNumber(body.page ?? 1)
  const filter = { ...rewardFilters(body), userId }
  let result = await listRewardProvenance(config, filter)
  for (let page = 1; page < target; page++) {
    if (!result.nextCursor) invalid()
    result = await listRewardProvenance(config, { ...filter, cursor: result.nextCursor })
  }
  const items = result.items.map(({ id, userId: _userId, kind: _kind, schemaVersion: _version, ttl: _ttl, ...item }) =>
    ({ ...item, id: digest(id) }))
  return { items, coverage: result.coverage, includeTest: result.includeTest,
    ...(result.nextCursor && target < MAX_REWARD_PAGES ? { nextCursor: String(target + 1) } : {}),
    limited: Boolean(result.nextCursor && target === MAX_REWARD_PAGES) }
}

async function orderHistory(config: ApiConfig, id: string) {
  if (!billingMode(config)) throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Payment environment unavailable.')
  const result = await recentOrders(config, id)
  return { more: result.more, orders: result.orders.map(({ userId, retryable: _retryable, ...order }) => {
    if (userId !== id) throw new Error('Unexpected payment history owner.')
    return order
  }) }
}

function supportAction(body: Record<string, unknown>) {
  const { action } = body
  if (action !== 'orders' && action !== 'rewards' && action !== 'builds') return invalid()
  const fields = action === 'rewards' ? [...BASE_FIELDS, 'includeTest', 'seasonId', 'page'] : BASE_FIELDS
  if (Object.keys(body).some(key => !fields.includes(key))) return invalid()
  return action
}

export const adminPlayerSupportHandler = createAdminRouteHandler({
  methods: ['POST'], errorMessage: 'Player support history unavailable.',
  handle: async (request, _context, origin) => {
    if (process.env.TRACKFORGE_ENABLED !== 'true')
      throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Cloud service temporarily unavailable.')
    const body = await readBody(request, MAX_BODY_CHARS)
    const action = supportAction(body)
    const config = getConfig()
    const { id } = await requireSupportRecipient(config, body.mode, body.value, body.binding)
    if (action === 'builds') return response(HTTP_STATUS.ok, await recordedBuilds(config, id), origin)
    const result = action === 'orders' ? await orderHistory(config, id) : await rewardHistory(config, body, id)
    return response(HTTP_STATUS.ok, result, origin)
  },
})

registerHttp('trackForgeAdminPlayerSupport', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/admin/players/support', handler: adminPlayerSupportHandler })
