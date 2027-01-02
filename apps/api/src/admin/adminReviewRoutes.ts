import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { getConfig } from '../infrastructure/config.js'
import { HttpError, readBody, response } from '../http/http.js'
import { cosmosPublicContentSafety } from '../moderation/publicContentSafety.js'
import { moderationCases, moderationLookup, type ModerationLookup } from '../moderation/moderationTriage.js'
import { reviewCommunityReport } from '../marketplace/trackMarketplaceRoutes.js'
import { isDigest } from '../tracks/trackBackup.js'
import { cosmosTrackMarketplace } from '../marketplace/trackMarketplace.js'
import { cupRevision } from '../cups/cupContentSafety.js'
import { readReportedCupReviewMetadata } from '../cups/cupReportedContent.js'
import type { Report } from '../moderation/publicContentSafety.js'
import type { ReviewAction } from '../moderation/moderationContracts.js'
import { listCreatorSuspensions, reverseCreatorSuspension } from '../moderation/creatorSuspensions.js'
import { recordAdminAction } from './adminActionHistory.js'

import { ADMIN_ORIGIN, authorizeModerator } from './adminIdentity.js'
export { ADMIN_ORIGIN, authorizeModerator } from './adminIdentity.js'

function distinctEvidence(members: readonly Report[]): Report[] {
  // The sorted members determine the original evidence order, even if later
  // reports replace a representative for the same evidence.
  return [...new Map(members.map(row => [JSON.stringify([row.cupBoardId ?? '', row.trackId, row.revision]), row])).values()]
}

function readLookup(value: unknown): ModerationLookup | undefined {
  if (!value || typeof value !== 'object') return undefined
  const lookup = value as Record<string, unknown>
  if (lookup.scope === 'creator' && typeof lookup.creatorKey === 'string' && isDigest(lookup.creatorKey))
    return { scope: 'creator', creatorKey: lookup.creatorKey }
  if (lookup.scope !== 'content' || typeof lookup.trackId !== 'string' || !isDigest(lookup.trackId) ||
      typeof lookup.revision !== 'string' || !isDigest(lookup.revision)) return undefined
  if (lookup.cupBoardId !== undefined && !isDigest(lookup.cupBoardId)) return undefined
  return { scope: 'content', trackId: lookup.trackId, revision: lookup.revision,
    ...(typeof lookup.cupBoardId === 'string' ? { cupBoardId: lookup.cupBoardId } : {}) }
}

async function limitedMap<T, R>(items: readonly T[], concurrency: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const output = new Array<R>(items.length)
  for (let start = 0; start < items.length; start += concurrency) {
    const batch = items.slice(start, start + concurrency)
    const values = await Promise.all(batch.map(work))
    values.forEach((value, index) => { output[start + index] = value })
  }
  return output
}

export async function adminReviewHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    const supplied = request.headers.get('origin')
    if (supplied !== ADMIN_ORIGIN) throw new HttpError(HTTP_STATUS.forbidden, 'Origin not allowed.')
    origin = supplied
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    await authorizeModerator(request)
    const config = getConfig()
    const safety = cosmosPublicContentSafety(config)
    if (request.method !== 'GET' && request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    const body = request.method === 'POST' ? await readBody(request, 512) : undefined
    if (!body) return await listModerationCases(config, safety, request.query, origin)
    return await reviewCommand(config, safety, body, origin, context)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Admin moderation operation failed', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Moderation unavailable. Refresh before retrying.' }, origin)
  }
}

type ModerationCase = ReturnType<typeof moderationCases>[number]
type ReviewSafety = ReturnType<typeof cosmosPublicContentSafety>

const CASES_PER_PAGE = 50
const CASE_LOOKUP_CONCURRENCY = 5

function queueFilters(query: URLSearchParams | undefined) {
  const rawPage = query?.get('page') ?? '1'
  const page = Number(rawPage)
  const monitoring = query?.get('monitoring')
  if (!/^\d+$/.test(rawPage) || !Number.isSafeInteger(page) || page < 1 ||
      (monitoring != null && monitoring !== '0' && monitoring !== '1'))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid moderation page.')
  return { page, monitoring: monitoring !== '0' }
}

async function listModerationCases(config: ReturnType<typeof getConfig>, safety: ReviewSafety,
  query: URLSearchParams | undefined, origin: string | undefined) {
  const filter = queueFilters(query)
  const cases = moderationCases(await safety.pendingAll(), Date.now())
  const needsReview = cases.filter(item => item.priority !== 'monitor').length
  const visibleCount = filter.monitoring ? cases.length : needsReview
  const pageCount = Math.max(1, Math.ceil(visibleCount / CASES_PER_PAGE))
  const page = Math.min(filter.page, pageCount)
  const first = (page - 1) * CASES_PER_PAGE
  // Triage already sorts monitored cases after every case requiring attention.
  const visible = cases.slice(first, Math.min(first + CASES_PER_PAGE, visibleCount))
  const market = cosmosTrackMarketplace(config)
  const titleCache = new Map<string, Promise<{ revision: string; title: string; author?: string } | undefined>>()
  const items = await limitedMap(visible, CASE_LOOKUP_CONCURRENCY, item => presentModerationCase(config, market, titleCache, item))
  return response(HTTP_STATUS.ok, { items, total: cases.length, needsReview, hasUrgent: cases[0]?.priority === 'urgent', page, pageCount }, origin)
}

async function reviewCommand(config: ReturnType<typeof getConfig>, safety: ReviewSafety,
  body: Record<string, unknown>, origin: string, context: InvocationContext) {
  if (body.action === 'list-suspensions') {
    return response(HTTP_STATUS.ok, await listCreatorSuspensions(config, body.cursor), origin)
  }
  if (body.action === 'unsuspend-creator') {
    const operation = await reverseCreatorSuspension(config, body.creatorKey, body.revision)
    await recordAdminAction(context, 'creator-unsuspended', operation)
    return response(HTTP_STATUS.noContent, undefined, origin)
  }
  return reviewModerationCase(config, safety, body, origin, context)
}

async function presentModerationCase(config: ReturnType<typeof getConfig>,
  market: ReturnType<typeof cosmosTrackMarketplace>,
  titleCache: Map<string, Promise<{ revision: string; title: string; author?: string } | undefined>>,
  { members, ...item }: ModerationCase) {
  const first = members[0]
  if (!first) throw new Error('Moderation case has no members.')
  const lookup = moderationLookup(first)
  const cacheKey = first.cupBoardId ? JSON.stringify(['cup', first.cupBoardId, first.trackId]) : JSON.stringify(['track', first.trackId])
  let titleRead = titleCache.get(cacheKey)
  if (!titleRead) {
    titleRead = first.cupBoardId
      ? readReportedCupReviewMetadata(config, first).then(entry => entry ? { revision: cupRevision(entry), title: entry.name } : undefined)
      : readTrackReviewTitle(market, first.trackId)
    titleCache.set(cacheKey, titleRead)
  }
  const metadata = await titleRead
  const title = metadata?.revision === first.revision ? (item.scope === 'creator' && metadata.author ? metadata.author : metadata.title) : undefined
  return { ...item, lookup, title: title ?? 'Previous revision', creatorKey: first.creatorKey,
    canSuspend: !members.some(row => row.cupLegacy), evidenceCount: distinctEvidence(members).length }
}

async function readTrackReviewTitle(market: ReturnType<typeof cosmosTrackMarketplace>, trackId: string) {
  if (!market.readReviewMetadata) throw new Error('Marketplace review metadata is unavailable.')
  const track = await market.readReviewMetadata(trackId)
  return track ? { revision: track.revision, title: track.name, author: track.author } : undefined
}

async function reviewModerationCase(config: ReturnType<typeof getConfig>, safety: ReviewSafety,
  body: Record<string, unknown>, origin: string | undefined, context: InvocationContext) {
  if (!isDigest(body.caseId)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid case.')
  const lookup = readLookup(body.lookup)
  if (body.lookup !== undefined && !lookup) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid case lookup.')
  const cases = moderationCases(lookup ? await safety.pendingForCase(lookup) : await safety.pendingAll(), Date.now())
  const item = cases.find(row => row.id === body.caseId)
  if (!item) throw new HttpError(HTTP_STATUS.conflict, 'Case is already resolved. Refresh.')
  if (body.action === 'inspect') return inspectModerationEvidence(config, item, body.evidenceIndex, origin)
  return applyModerationDecision(config, item, body.action, origin, context)
}

async function inspectModerationEvidence(config: ReturnType<typeof getConfig>, item: ModerationCase,
  rawIndex: unknown, origin: string | undefined) {
  const index = rawIndex ?? 0
  if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid evidence index.')
  const evidence = distinctEvidence(item.members)[index]
  if (!evidence) throw new HttpError(HTTP_STATUS.notFound, 'Evidence no longer available.')
  const result = await reviewCommunityReport(config, { action: 'inspect', reporter: evidence.userId, reportId: evidence.id })
  return response(result.status ?? 200, result.jsonBody, origin)
}

function caseDecision(item: ModerationCase, action: unknown): ReviewAction {
  if (action !== 'dismissed' && action !== 'creator-suspended' && action !== 'track-hidden' && action !== 'cup-entry-hidden')
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid review action.')
  if ((action === 'track-hidden' && item.scope !== 'track') || (action === 'cup-entry-hidden' && item.scope !== 'cup-entry') ||
      (action === 'creator-suspended' && item.members.some(row => row.cupLegacy)))
    throw new HttpError(HTTP_STATUS.badRequest, 'Decision does not match this case.')
  if (item.requested.some(previous => previous !== action)) throw new HttpError(HTTP_STATUS.conflict, 'Retry the existing decision first.')
  return action
}

async function applyModerationDecision(config: ReturnType<typeof getConfig>, item: ModerationCase,
  command: unknown, origin: string | undefined, context: InvocationContext) {
  const action = caseDecision(item, command)
  // Reuse the existing concurrency-checked, retryable decision for each member.
  // Partial progress is safe: the next refresh shows the remaining pending reports.
  for (const report of item.members) await reviewCommunityReport(config, { action, reporter: report.userId, reportId: report.id })
  // Decisions consume members in this order. The last member still identifies
  // the same decision if the operator completes a partially processed case.
  const last = item.members.at(-1)
  if (last) await recordAdminAction(context, action, [item.id, last.id, last.userId, last.createdAt])
  return response(HTTP_STATUS.noContent, undefined, origin)
}
registerHttp('trackForgeAdminReview', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/review', handler: adminReviewHandler })
