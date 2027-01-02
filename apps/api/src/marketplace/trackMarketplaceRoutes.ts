import { readBoundedText } from '../http/boundedBody.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { backendExceptionDetails, backendExceptionRecord, logBackendException } from '../infrastructure/backendException.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { gameUser, registeredGameUser } from '../auth/auth.js'
import { getConfig, type ApiConfig } from '../infrastructure/config.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { registeredPlayerName } from '../auth/playerNames.js'
import { cosmosTrackMarketplace } from './trackMarketplace.js'
import { TrackMarketplace, type PublicTrackFilters } from './trackMarketplace.js'
import { digest, isDigest, MAX_EXPORTED_TRACK_ID_CHARS, MAX_TRACK_BYTES } from '../tracks/trackBackup.js'
import { COMMUNITY_POLICY_VERSION } from '../../../../src/domain/community/publicContentPolicy.js'
import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { cosmosPublicContentSafety, reportSubmission, type Report } from '../moderation/publicContentSafety.js'
import { cupRevision } from '../cups/cupContentSafety.js'
import { hideReportedCupContent, readReportedCupContent } from '../cups/cupReportedContent.js'
import { decodeContent } from '../infrastructure/compressedContent.js'
import { normalizeTrackTags } from '../../../../src/domain/track/trackDiscovery.js'
import { readMarketplaceCursor } from './marketplaceCursor.js'
import { decodeDriftPublicationProof } from '../../../../src/domain/race/driftPublicationProof.js'
import { MAX_REPLAY_BYTES } from '../verification/replayContract.js'

const PUBLICATION_BODY_OVERHEAD = 4096
const MAX_PUBLICATION_BYTES = MAX_TRACK_BYTES + MAX_REPLAY_BYTES + PUBLICATION_BODY_OVERHEAD
const MAX_VOTE_BYTES = 1024
const MAX_REPORT_CHARS = 512
const MAX_SEARCH_CHARS = 128

export function assertCommunityPolicy(value: unknown): void {
  if (value !== COMMUNITY_POLICY_VERSION) throw new HttpError(HTTP_STATUS.conflict, 'Accept the current community rules in the latest version of the game before publishing.')
}

export function marketplaceHandler(action: 'list' | 'download' | 'publish' | 'unpublish' | 'vote' | 'report' | 'block' | 'blocked') {
  return async (request: HttpRequest, context: InvocationContext) => {
    let origin: string | undefined
    try {
      origin = allowedOrigin(request)
      if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
      if (process.env.TRACKFORGE_ENABLED !== 'true') return response(HTTP_STATUS.serviceUnavailable, { error: 'Cloud service temporarily unavailable.' }, origin)
      const config = getConfig()
      const userId = await (action === 'list' || action === 'download' ? gameUser : registeredGameUser)(request, config.googleClientId)
      const safety = cosmosPublicContentSafety(config)
      const marketplace = new TrackMarketplace(cosmosTrackMarketplace(config), undefined, safety)
      return await dispatchMarketplaceAction(action, request, { origin, config, userId, safety, marketplace })
    } catch (error) {
      if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
      logMarketplaceFailure(context, action, request, error)
      return response(HTTP_STATUS.serviceUnavailable, { error: 'Public track marketplace unavailable.' }, origin)
    }
  }
}

function logMarketplaceFailure(context: InvocationContext, action: MarketplaceAction, request: HttpRequest, error: unknown): void {
  // Only fixed actions and the reviewed sort value; no request content.
  const sort = action === 'list' && request.query.get('sort') === 'top' ? 'top' : undefined
  context.error('Public track marketplace request failed', backendExceptionRecord({ ...backendExceptionDetails(error), ...{ action, sort } }))
}

type MarketplaceSafety = ReturnType<typeof cosmosPublicContentSafety>
type MarketplaceService = TrackMarketplace
type MarketplaceAction = 'list' | 'download' | 'publish' | 'unpublish' | 'vote' | 'report' | 'block' | 'blocked'

interface MarketplaceRequestContext {
  readonly origin: string | undefined
  readonly config: ApiConfig
  readonly userId: string
  readonly safety: MarketplaceSafety
  readonly marketplace: MarketplaceService
}

async function dispatchMarketplaceAction(action: MarketplaceAction, request: HttpRequest,
  { origin, config, userId, safety, marketplace }: MarketplaceRequestContext) {
  if (action === 'report') return submitTrackReport(request, origin, marketplace, userId)
  if (action === 'block') return blockTrackCreator(request, origin, marketplace, userId)
  if (action === 'blocked') return manageBlockedCreator(request, origin, safety, userId)
  if (action === 'list') return listMarketplaceTracks(request, origin, marketplace, userId)
  if (action === 'vote') return castTrackVote(request, origin, marketplace, userId)
  if (action === 'download') return downloadMarketplaceTrack(request, origin, marketplace, userId)
  if (action === 'unpublish') return unpublishMarketplaceTrack(request, origin, marketplace, userId)
  return publishMarketplaceTrack(request, origin, config, marketplace, userId)
}

async function submitTrackReport(request: HttpRequest, origin: string | undefined, marketplace: MarketplaceService, userId: string) {
  const input = reportSubmission(await readBody(request, MAX_REPORT_CHARS))
  await marketplace.report(userId, request.params.trackId ?? '', input, Date.now())
  return response(HTTP_STATUS.noContent, undefined, origin)
}

async function blockTrackCreator(request: HttpRequest, origin: string | undefined, marketplace: MarketplaceService, userId: string) {
  await marketplace.blockCreator(userId, request.params.trackId ?? '')
  return response(HTTP_STATUS.noContent, undefined, origin)
}

async function manageBlockedCreator(request: HttpRequest, origin: string | undefined, safety: MarketplaceSafety, userId: string) {
  if (request.method === 'GET') return response(HTTP_STATUS.ok, { items: await safety.blocked(userId) }, origin)
  const creatorKey = request.params.creatorKey
  if (!isDigest(creatorKey)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid creator.')
  await safety.setBlock(userId, creatorKey)
  return response(HTTP_STATUS.noContent, undefined, origin)
}

function readTagFilter(tags: readonly string[]) {
  if (!tags.length) return undefined
  const normalizedTags = normalizeTrackTags(tags)
  if (!normalizedTags || normalizedTags.length !== tags.length) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid track tag filter.')
  return normalizedTags
}

function decodeMarketplaceFilters(query: HttpRequest['query']): PublicTrackFilters {
  const tags = readTagFilter(query.getAll('tag'))
  const duration = query.get('duration')
  if (duration !== null && duration !== 'short' && duration !== 'medium' && duration !== 'long') throw new HttpError(HTTP_STATUS.badRequest, 'Invalid ghost duration filter.')
  const environment = query.get('environment')
  const kind = readCourseKind(query.get('kind'))
  return { ...(environment ? { environment } : {}), ...(duration ? { duration } : {}), ...(tags ? { tags } : {}), ...(kind ? { kind } : {}) }
}

function readCourseKind(kind: string | null): PublicTrackFilters['kind'] {
  if (kind === null) return undefined
  if (kind === 'race' || kind === 'drift' || kind === 'all') return kind
  throw new HttpError(HTTP_STATUS.badRequest, 'Invalid course filter.')
}

async function listMarketplaceTracks(request: HttpRequest, origin: string | undefined,
  marketplace: MarketplaceService, userId: string) {
  if (request.method !== 'GET') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
  const localTrackId = request.query.get('localTrackId')
  if (localTrackId !== null) return response(HTTP_STATUS.ok, await marketplace.findOwned(userId, localTrackId), origin)
  const cursor = readMarketplaceCursor(request.query.get('cursor') ?? undefined)
  const sort = request.query.get('sort') ?? 'new'
  if (sort !== 'new' && sort !== 'top') throw new HttpError(HTTP_STATUS.badRequest, 'Invalid market sort.')
  const search = request.query.get('q')?.trim() ?? ''
  if (search.length > MAX_SEARCH_CHARS) throw new HttpError(HTTP_STATUS.badRequest, 'Search is too long.')
  const filters = decodeMarketplaceFilters(request.query)
  const creatorOf = request.query.get('creatorOf')
  const page = creatorOf !== null
    ? await marketplace.listByCreator(userId, creatorOf, { cursor, sort, search, filters })
    : await marketplace.list(userId, cursor, sort, search, filters)
  return response(HTTP_STATUS.ok, page, origin)
}

async function castTrackVote(request: HttpRequest, origin: string | undefined, marketplace: MarketplaceService, userId: string) {
  if (request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
  const raw = await readBoundedText(request, { maxBytes: MAX_VOTE_BYTES }, 'Vote is too large.')
  let body: { revision?: unknown; value?: unknown }
  try { body = JSON.parse(raw) } catch { throw new HttpError(HTTP_STATUS.badRequest, 'Invalid vote.') }
  if (!body || typeof body !== 'object') throw new HttpError(HTTP_STATUS.badRequest, 'Invalid vote.')
  return response(HTTP_STATUS.ok, await marketplace.vote(userId, request.params.trackId ?? '', body.revision, body.value), origin)
}

async function downloadMarketplaceTrack(request: HttpRequest, origin: string | undefined,
  marketplace: MarketplaceService, userId: string) {
  if (request.method !== 'GET') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
  return response(HTTP_STATUS.ok, await marketplace.download(userId, request.params.trackId ?? ''), origin)
}

async function unpublishMarketplaceTrack(request: HttpRequest, origin: string | undefined,
  marketplace: MarketplaceService, userId: string) {
  if (request.method !== 'DELETE') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
  await marketplace.unpublish(userId, request.params.trackId ?? '')
  return response(HTTP_STATUS.noContent, undefined, origin)
}

async function publishMarketplaceTrack(request: HttpRequest, origin: string | undefined, config: ApiConfig,
  marketplace: MarketplaceService, userId: string) {
  if (request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
  const raw = await readBoundedText(request, { maxBytes: MAX_PUBLICATION_BYTES }, 'Track publication is too large.')
  const { localTrackId, content, policyVersion, driftProof } = decodePublicationBody(raw)
  assertCommunityPolicy(policyVersion)
  const author = await registeredPlayerName(config, userId)
  const published = await marketplace.publish(userId, localTrackId, content, Date.now(), driftProof ? { accountName: author, driftProof } : author)
  return response(HTTP_STATUS.ok, published, origin)
}

function readPublicationFields(raw: string) {
  let body: { localTrackId?: unknown; content?: unknown; policyVersion?: unknown; driftProof?: unknown }
  try { body = JSON.parse(raw) } catch { throw new HttpError(HTTP_STATUS.badRequest, 'Invalid publishing request.') }
  if (!body || typeof body !== 'object' || typeof body.localTrackId !== 'string' || !body.localTrackId || body.localTrackId.length > MAX_EXPORTED_TRACK_ID_CHARS ||
      typeof body.content !== 'string' || !body.content) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid publishing request.')
  return { localTrackId: body.localTrackId, content: body.content, policyVersion: body.policyVersion, proof: body.driftProof }
}

function decodePublicationBody(raw: string) {
  const { localTrackId, content, policyVersion, proof } = readPublicationFields(raw)
  const driftProof = proof === undefined ? undefined : decodeDriftPublicationProof(proof)
  if (proof !== undefined && !driftProof) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Drift finish proof.')
  if (Buffer.byteLength(content, 'utf8') > MAX_TRACK_BYTES ||
      (driftProof && JSON.stringify(driftProof).length > MAX_REPLAY_BYTES)) {
    throw new HttpError(HTTP_STATUS.contentTooLarge, 'Track publication is too large.')
  }
  return { localTrackId, content, policyVersion, driftProof }
}

registerHttp('trackForgePublicTracks', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/tracks/public', handler: (request, context) => marketplaceHandler(request.method === 'POST' ? 'publish' : 'list')(request, context) })
registerHttp('trackForgePublicTrack', { methods: ['GET', 'DELETE', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/tracks/public/{trackId}', handler: (request, context) => marketplaceHandler(request.method === 'DELETE' ? 'unpublish' : 'download')(request, context) })

registerHttp('trackForgePublicTrackVote', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/tracks/public/{trackId}/vote', handler: marketplaceHandler('vote') })

registerHttp('trackForgePublicTrackReport', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/tracks/public/{trackId}/report', handler: marketplaceHandler('report') })
registerHttp('trackForgePublicTrackBlockCreator', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/tracks/public/{trackId}/block-creator', handler: marketplaceHandler('block') })
registerHttp('trackForgeBlockedPublicCreators', { methods: ['GET', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/community/blocked', handler: marketplaceHandler('blocked') })
registerHttp('trackForgeUnblockPublicCreator', { methods: ['DELETE', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/community/blocked/{creatorKey}', handler: marketplaceHandler('blocked') })

/** Azure Functions enforces the function key; the app never receives it. No CORS for operator routes. */
export async function communityReviewHandler(request: HttpRequest, context: InvocationContext) {
  try {
    const config = getConfig()
    if (request.method === 'GET') {
      const safety = cosmosPublicContentSafety(config)
      const marketplace = cosmosTrackMarketplace(config)
      const queue = await safety.pending()
      return response(HTTP_STATUS.ok, { items: await Promise.all(queue.map(async ({ _etag: _, ...report }) => {
        if (report.cupBoardId) {
          const entry = await readReportedCupContent(config, report)
          return { ...report, cupEntry: entry && cupRevision(entry) === report.revision ? { name: entry.name } : null }
        }
        if (!marketplace.readReviewMetadata) throw new Error('Marketplace review metadata is unavailable.')
        const track = await marketplace.readReviewMetadata(report.trackId)
        return { ...report, publication: track ? { name: track.name, author: track.author, revision: track.revision, hidden: track.moderated === true } : null }
      })) })
    }
    if (request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    const body = await readBody(request, MAX_REPORT_CHARS)
    return await reviewCommunityReport(config, body)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message })
    logBackendException(context, 'Community moderation operation failed', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Community moderation is unavailable.' })
  }
}
registerHttp('trackForgeCommunityReview', { methods: ['GET', 'POST'], authLevel: 'function', route: 'trackforge/community/review', handler: communityReviewHandler })

/** Shared operator decision path; callers must authenticate before invoking it. */
export async function reviewCommunityReport(config: ApiConfig, body: Record<string, unknown>) {
  const safety = cosmosPublicContentSafety(config)
  const { action } = body
  if (action === 'unsuspend-creator') {
    if (!isDigest(body.creatorKey)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid creator.')
    await safety.unsuspend(body.creatorKey)
    return response(HTTP_STATUS.noContent)
  }
  if (action !== 'inspect' && action !== 'dismissed' && action !== 'track-hidden' && action !== 'cup-entry-hidden' && action !== 'creator-suspended') throw new HttpError(HTTP_STATUS.badRequest, 'Invalid review action.')
  if (!isPlayerId(body.reporter) || !isDigest(body.reportId)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid report.')
  const report = await safety.byId(body.reporter, body.reportId)
  if (action === 'inspect') {
    if (!report) throw new HttpError(HTTP_STATUS.notFound, 'Report not found.')
    return inspectCommunityReport(config, report)
  }
  return completeCommunityReview(config, safety, { reporter: body.reporter, reportId: body.reportId }, report, action)
}

type ReviewAction = 'dismissed' | 'track-hidden' | 'cup-entry-hidden' | 'creator-suspended'

async function inspectCommunityReport(config: ApiConfig, report: Report) {
  if (report.cupBoardId) {
    const entry = await readReportedCupContent(config, report)
    if (!entry || cupRevision(entry) !== report.revision) throw new HttpError(HTTP_STATUS.conflict, 'The reported Cup entry has changed.')
    return response(HTTP_STATUS.ok, { entryId: entry.id, revision: report.revision, name: entry.name, timeMs: entry.timeMs, ...(entry.ghosts ? { ghosts: entry.ghosts } : {}) })
  }
  const track = await cosmosTrackMarketplace(config).read(report.trackId)
  if (!track || track.revision !== report.revision) throw new HttpError(HTTP_STATUS.conflict, 'The reported revision is no longer available.')
  const content = decodeContent(track.payload, MAX_TRACK_BYTES)
  if (digest(content) !== track.revision) throw new Error('Published track content is corrupted.')
  return response(HTTP_STATUS.ok, { trackId: report.trackId, revision: report.revision, content })
}

function isContentHide(action: ReviewAction): boolean {
  return action === 'track-hidden' || action === 'cup-entry-hidden'
}

function validateReviewDecision(report: Report, action: ReviewAction): void {
  if ((action === 'track-hidden' && report.cupBoardId) || (action === 'cup-entry-hidden' && !report.cupBoardId))
    throw new HttpError(HTTP_STATUS.badRequest, 'This decision does not match the reported content.')
  if (action === 'creator-suspended' && report.cupLegacy) throw new HttpError(HTTP_STATUS.conflict, 'Legacy Cup entries cannot be tied to a creator account. Hide the entry instead.')
}

async function completeCommunityReview(config: ApiConfig, safety: ReturnType<typeof cosmosPublicContentSafety>,
  { reporter, reportId }: { reporter: string; reportId: string }, initial: Report | undefined, action: ReviewAction) {
  let report = initial
  if (!report) throw new HttpError(HTTP_STATUS.notFound, 'Report not found.')
  validateReviewDecision(report, action)
  if (report.review === action) return response(HTTP_STATUS.noContent)
  if (report.review !== 'pending') throw new HttpError(HTTP_STATUS.conflict, 'Report was already reviewed.')
  if (!report.requestedReview) {
    await safety.reviewState(report, { review: 'pending', requestedReview: action })
    report = await safety.byId(reporter, reportId)
    if (!report) throw new HttpError(HTTP_STATUS.notFound, 'Report not found.')
  }
  if (report.review === action) return response(HTTP_STATUS.noContent)
  if (report.requestedReview !== action) throw new HttpError(HTTP_STATUS.conflict, 'A different review is already in progress.')
  try {
    await applyReviewDecision(config, safety, report, action)
  } catch (error) {
    // A stale revision never gets modified; release this claim so the
    // operator can dismiss it or review the creator instead.
    if (error instanceof HttpError && error.status === HTTP_STATUS.conflict && isContentHide(action)) {
      await safety.reviewState(report, { review: 'pending' })
    }
    throw error
  }
  await safety.reviewState(report, { review: action })
  return response(HTTP_STATUS.noContent)
}

async function applyReviewDecision(config: ApiConfig, safety: MarketplaceSafety, report: Report, action: ReviewAction): Promise<void> {
  if (action === 'track-hidden') {
    const marketplace = cosmosTrackMarketplace(config)
    if (!marketplace.hide) throw new Error('Marketplace moderation is unavailable.')
    await marketplace.hide(report.trackId, report.revision)
  }
  if (action === 'cup-entry-hidden' && report.cupBoardId)
    await hideReportedCupContent(config, report)
  if (action === 'creator-suspended') await safety.suspend(report.creatorKey)
}

