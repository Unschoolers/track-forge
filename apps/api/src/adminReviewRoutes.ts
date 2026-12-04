import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { verifyGoogleUser } from './auth.js'
import { getConfig } from './config.js'
import { HttpError, readBody, response } from './http.js'
import { cosmosPublicContentSafety } from './publicContentSafety.js'
import { moderationCases } from './moderationTriage.js'
import { reviewCommunityReport } from './trackMarketplaceRoutes.js'
import { isDigest } from './trackBackup.js'
import { cosmosTrackMarketplace } from './trackMarketplace.js'
import { cosmosContainer } from './cloudCosmos.js'
import { cupRevision, readCupContent } from './cupContentSafety.js'
import type { Report } from './publicContentSafety.js'

export const ADMIN_ORIGIN = 'https://unschoolers.github.io'

/** Dedicated Google OAuth web audience and immutable subject; never authorize by email or Origin alone. */
export async function authorizeModerator(request: HttpRequest): Promise<void> {
  const clientId = process.env.TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID?.trim()
  const owner = process.env.TRACKFORGE_ADMIN_GOOGLE_SUB?.trim()
  if (!clientId || !/^[0-9]{1,128}$/.test(owner ?? '')) throw new HttpError(503, 'Moderation dashboard is not configured.')
  if (await verifyGoogleUser(request, clientId) !== owner) throw new HttpError(403, 'Administrator access required.')
}

function distinctEvidence(members: readonly Report[]): Report[] {
  return [...new Map(members.map(row => [JSON.stringify([row.cupBoardId ?? '', row.trackId, row.revision]), row])).values()]
}

export async function adminReviewHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    const supplied = request.headers.get('origin')
    if (supplied !== ADMIN_ORIGIN) throw new HttpError(403, 'Origin not allowed.')
    origin = supplied
    if (request.method === 'OPTIONS') return response(204, undefined, origin)
    await authorizeModerator(request)
    const config = getConfig()
    const safety = cosmosPublicContentSafety(config)
    if (request.method !== 'GET' && request.method !== 'POST') throw new HttpError(405, 'Method not allowed.')
    const body = request.method === 'POST' ? await readBody(request, 512) : undefined
    if (body?.action === 'unsuspend-creator') {
      const result = await reviewCommunityReport(config, body)
      return response(result.status ?? 204, result.jsonBody, origin)
    }
    const cases = moderationCases(await safety.pendingAll(), Date.now())
    if (!body) {
      // No reporter identity, Google subject, report ID or unreviewed payload is sent in the list.
      const market = cosmosTrackMarketplace(config)
      const items = await Promise.all(cases.slice(0, 50).map(async ({ members, ...item }) => {
        const first = members[0]!
        let title: string | undefined
        if (first.cupBoardId) {
          const entry = await readCupContent(cosmosContainer(config, 'records'), first.cupBoardId, first.trackId)
          if (entry && cupRevision(entry) === first.revision) title = entry.name
        } else {
          const track = await market.readReviewMetadata!(first.trackId)
          if (track?.revision === first.revision) title = item.scope === 'creator' ? track.author : track.name
        }
        return { ...item, title: title ?? 'Previous revision', creatorKey: first.creatorKey,
          canSuspend: !members.some(row => row.cupLegacy), evidenceCount: distinctEvidence(members).length }
      }))
      return response(200, { items, total: cases.length, needsReview: cases.filter(item => item.priority !== 'monitor').length }, origin)
    }
    if (!isDigest(body.caseId)) throw new HttpError(400, 'Invalid case.')
    const item = cases.find(row => row.id === body.caseId)
    if (!item) throw new HttpError(409, 'Case is already resolved. Refresh.')
    const action = body.action
    if (action === 'inspect') {
      const index = body.evidenceIndex ?? 0
      if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0) throw new HttpError(400, 'Invalid evidence index.')
      const evidence = distinctEvidence(item.members)[index]
      if (!evidence) throw new HttpError(404, 'Evidence no longer available.')
      const result = await reviewCommunityReport(config, { action, reporter: evidence.userId, reportId: evidence.id })
      return response(result.status ?? 200, result.jsonBody, origin)
    }
    if (action !== 'dismissed' && action !== 'creator-suspended' && action !== 'track-hidden' && action !== 'cup-entry-hidden')
      throw new HttpError(400, 'Invalid review action.')
    if ((action === 'track-hidden' && item.scope !== 'track') || (action === 'cup-entry-hidden' && item.scope !== 'cup-entry') ||
        (action === 'creator-suspended' && item.members.some(row => row.cupLegacy)))
      throw new HttpError(400, 'Decision does not match this case.')
    if (item.requested.some(previous => previous !== action)) throw new HttpError(409, 'Retry the existing decision first.')
    // Reuse the existing concurrency-checked, retryable decision for each member.
    // Partial progress is safe: the next refresh shows the remaining pending reports.
    for (const report of item.members) await reviewCommunityReport(config, { action, reporter: report.userId, reportId: report.id })
    return response(204, undefined, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    context.error('Admin moderation operation failed', error instanceof Error ? error.name : 'Unknown error')
    return response(503, { error: 'Moderation unavailable. Refresh before retrying.' }, origin)
  }
}
app.http('trackForgeAdminReview', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/review', handler: adminReviewHandler })
