import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { getConfig } from '../infrastructure/config.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError, readBody, response } from '../http/http.js'
import { createAdminRouteHandler } from './adminRoute.js'
import { giftProtocolVersion } from '../progression/giftProtocol.js'
import { readProgress } from '../progression/repository.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { listRewardProvenance, type RewardProvenanceFilter } from '../progression/rewardProvenanceQuery.js'

const MAX_BODY_CHARS = 12_288
const SEASON_ID = /^[A-Za-z0-9_-]{1,128}$/

function parseFilter(body: Record<string, unknown>): RewardProvenanceFilter {
  if (Object.keys(body).some(key => !['userId', 'seasonId', 'cursor', 'includeTest'].includes(key)) ||
      !isPlayerId(body.userId) ||
      (body.seasonId !== undefined && (typeof body.seasonId !== 'string' || !SEASON_ID.test(body.seasonId))) ||
      (body.cursor !== undefined && typeof body.cursor !== 'string') ||
      (body.includeTest !== undefined && typeof body.includeTest !== 'boolean'))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid reward provenance request.')
  return { userId: body.userId, ...(body.seasonId === undefined ? {} : { seasonId: body.seasonId }),
    ...(body.cursor === undefined ? {} : { cursor: body.cursor }),
    ...(body.includeTest === undefined ? {} : { includeTest: body.includeTest }) }
}

export const adminRewardProvenanceHandler = createAdminRouteHandler({
  methods: ['POST'],
  errorMessage: 'Reward provenance unavailable.',
  handle: async (request, _context, origin) => {
    if (process.env.TRACKFORGE_ENABLED !== 'true')
      throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Cloud service temporarily unavailable.')
    const version = giftProtocolVersion(request.query, true)
    const parsed = parseFilter(await readBody(request, MAX_BODY_CHARS))
    const filter: RewardProvenanceFilter = version === 1 ? parsed : { ...parsed, version }
    const config = getConfig()
    await requireAccountNotDeleting(config, filter.userId)
    const progress = await readProgress(config, filter.userId)
    if (!progress) throw new HttpError(HTTP_STATUS.notFound, 'Player not found.')
    if (progress.accountDeletionRequestedAt !== undefined)
      throw new HttpError(HTTP_STATUS.gone, 'This account is being deleted.')
    return response(HTTP_STATUS.ok, await listRewardProvenance(config, filter), origin)
  },
})

registerHttp('trackForgeAdminRewardProvenance', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/admin/reward-provenance', handler: adminRewardProvenanceHandler })
