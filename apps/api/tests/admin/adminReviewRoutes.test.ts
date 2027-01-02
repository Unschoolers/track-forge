import { requireFixture } from '../../../../tests/fixtures/requireFixture.js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HttpRequest } from '@azure/functions'
import { testRequest } from '../httpScenario.js'
import { adminReviewHandler, authorizeModerator, ADMIN_ORIGIN } from '../../src/admin/adminReviewRoutes.js'
import { verifyGoogleUser } from '../../src/auth/auth.js'
import { moderationCaseId, moderationCases, moderationLookup } from '../../src/moderation/moderationTriage.js'
import type { Report } from '../../src/moderation/publicContentSafety.js'
import { digest } from '../../src/tracks/trackBackup.js'
const mocks = vi.hoisted(() => ({ pendingAll: vi.fn(), pendingForCase: vi.fn(), review: vi.fn(), marketplace: vi.fn() }))
vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/auth/auth.js', () => ({ verifyGoogleUser: vi.fn(), gameUser: vi.fn() }))
vi.mock('../../src/marketplace/trackMarketplaceRoutes.js', () => ({ reviewCommunityReport: mocks.review }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({ cosmosEndpoint: 'https://example.test/', databaseId: 'test', googleClientId: 'client' }) }))
vi.mock('../../src/moderation/publicContentSafety.js', () => ({ cosmosPublicContentSafety: () => ({ pendingAll: mocks.pendingAll, pendingForCase: mocks.pendingForCase }) }))
vi.mock('../../src/marketplace/trackMarketplace.js', () => ({ cosmosTrackMarketplace: mocks.marketplace }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: () => ({}) }))
vi.mock('../../src/cups/cupContentSafety.js', () => ({ cupRevision: vi.fn(), readCupReviewMetadata: vi.fn() }))
beforeEach(() => {
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID', 'admin-audience')
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_SUB', '123')
  vi.mocked(verifyGoogleUser).mockResolvedValue('123')
})
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })
it('fails closed without owner configuration and rejects a valid non-owner identity', async () => {
  const request = {} as HttpRequest
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID', '')
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_SUB', '')
  await expect(authorizeModerator(request)).rejects.toMatchObject({ status: 503 })
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID', 'admin-audience')
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_SUB', '123')
  vi.mocked(verifyGoogleUser).mockResolvedValueOnce('456').mockResolvedValueOnce('123')
  await expect(authorizeModerator(request)).rejects.toMatchObject({ status: 403 })
  await expect(authorizeModerator(request)).resolves.toBeUndefined()
  expect(verifyGoogleUser).toHaveBeenLastCalledWith(request, 'admin-audience')
})

const makeReport = (userId: string, patch: Partial<Report> = {}): Report => ({
  id: userId, userId, trackId: digest('track'), creatorKey: digest('creator'), kind: 'creator', reason: 'spam',
  revision: digest('revision'), type: 'public-content-report', review: 'pending', createdAt: 100, ...patch,
})
function post(body: unknown): HttpRequest {
  return testRequest('POST', { headers: { origin: ADMIN_ORIGIN }, json: body })
}
function get(): HttpRequest { return { method: 'GET', headers: new Headers({ origin: ADMIN_ORIGIN }) } as HttpRequest }
const context = { error: vi.fn() } as unknown as Parameters<typeof adminReviewHandler>[1]
it('uses one case-scoped query and stable evidence identity for inspect across Catalog and Cup reports', async () => {
  const reports = [makeReport('cup', {
    trackId: digest('cup-entry'), cupBoardId: 'weekly-board', kind: 'creator', createdAt: 50,
  }), makeReport('catalog', { trackId: digest('catalog-track') })]
  mocks.pendingForCase.mockResolvedValue(reports)
  const caseId = moderationCaseId(requireFixture(reports[0]))
  mocks.review.mockResolvedValue({ status: 200, jsonBody: { name: 'Synthetic evidence' } })
  const result = await adminReviewHandler(post({ action: 'inspect', caseId, lookup: moderationLookup(requireFixture(reports[0])), evidenceIndex: 1 }), context)
  expect(result.status).toBe(200)
  expect(result.headers).toMatchObject({ 'Access-Control-Allow-Origin': ADMIN_ORIGIN })
  expect(mocks.pendingForCase).toHaveBeenCalledTimes(1)
  expect(mocks.pendingAll).not.toHaveBeenCalled()
  expect(mocks.review).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ reporter: 'catalog', reportId: 'catalog', action: 'inspect' }))
})
it('keeps legacy creator and Cup-entry reports together for scoped inspect and decisions', async () => {
  const cupEntry = makeReport('entry-reporter', { kind: 'cup-entry', trackId: digest('cup-row'), cupBoardId: digest('cup-board'), revision: digest('cup-revision') })
  const legacyCreator = makeReport('legacy-reporter', { kind: 'creator', cupLegacy: true, trackId: cupEntry.trackId,
    cupBoardId: cupEntry.cupBoardId, revision: cupEntry.revision, createdAt: 200 })
  const lookup = moderationLookup(legacyCreator)
  expect(lookup).toEqual({ scope: 'content', trackId: cupEntry.trackId, revision: cupEntry.revision, cupBoardId: cupEntry.cupBoardId })
  expect(moderationCaseId(cupEntry)).toBe(moderationCaseId(legacyCreator))
  expect(moderationCases([legacyCreator, cupEntry], 300)[0]?.members.map(row => row.userId)).toEqual(['entry-reporter', 'legacy-reporter'])
  mocks.pendingForCase.mockResolvedValue([legacyCreator, cupEntry])
  mocks.review.mockResolvedValue({ status: 200, jsonBody: { name: 'Synthetic Cup evidence' } })
  const inspect = await adminReviewHandler(post({ action: 'inspect', caseId: moderationCaseId(legacyCreator), lookup, evidenceIndex: 0 }), context)
  expect(inspect.status).toBe(200)
  expect(mocks.review).toHaveBeenCalledTimes(1)
  expect(['entry-reporter', 'legacy-reporter']).toContain(requireFixture(mocks.review.mock.calls[0])[1].reporter)
  mocks.review.mockClear()
  const decision = await adminReviewHandler(post({ action: 'cup-entry-hidden', caseId: moderationCaseId(legacyCreator), lookup }), context)
  expect(decision.status).toBe(204)
  expect(decision.headers).toMatchObject({ 'Access-Control-Allow-Origin': ADMIN_ORIGIN })
  expect(mocks.review).toHaveBeenCalledTimes(2)
  expect(mocks.review).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ reporter: 'entry-reporter', action: 'cup-entry-hidden' }))
  expect(mocks.review).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ reporter: 'legacy-reporter', action: 'cup-entry-hidden' }))
})
it('rejects stale evidence when the scoped query no longer reproduces the submitted case ID', async () => {
  const report = makeReport('catalog')
  mocks.pendingForCase.mockResolvedValue([report])
  const result = await adminReviewHandler(post({ action: 'dismissed', caseId: digest('stale-case'), lookup: moderationLookup(report) }), context)
  expect(result.status).toBe(409)
  expect(mocks.pendingAll).not.toHaveBeenCalled()
  expect(mocks.review).not.toHaveBeenCalled()
})
it('rejects a malformed supplied descriptor instead of falling back to the global queue', async () => {
  const result = await adminReviewHandler(post({ action: 'dismissed', caseId: digest('case'), lookup: { scope: 'content' } }), context)
  expect(result.status).toBe(400)
  expect(mocks.pendingAll).not.toHaveBeenCalled()
  expect(mocks.pendingForCase).not.toHaveBeenCalled()
})
it('retries an interrupted decision for the remaining scoped reports', async () => {
  const reports = [makeReport('one', { requestedReview: 'dismissed' }), makeReport('two', { requestedReview: 'dismissed' })]
  mocks.pendingForCase.mockResolvedValue(reports)
  mocks.review.mockResolvedValue({ status: 204 })
  const body = { action: 'dismissed', caseId: moderationCaseId(requireFixture(reports[0])), lookup: moderationLookup(requireFixture(reports[0])) }
  const result = await adminReviewHandler(post(body), context)
  expect(result.status).toBe(204)
  expect(mocks.pendingForCase).toHaveBeenCalledTimes(1)
  expect(mocks.pendingAll).not.toHaveBeenCalled()
  expect(mocks.review).toHaveBeenCalledTimes(2)
})
it('pages the full projected list while bounding and reusing title metadata reads', async () => {
  const reports = Array.from({ length: 9 }, (_, index) => makeReport(`user-${index}`, {
    id: digest(`report-${index}`), kind: 'track', trackId: digest(`track-${index === 1 ? 0 : index}`), revision: digest(`revision-${index}`),
  }))
  mocks.pendingAll.mockResolvedValue(reports)
  let active = 0
  let maximumActive = 0
  const readReviewMetadata = vi.fn(async (trackId: string) => {
    active++
    maximumActive = Math.max(maximumActive, active)
    await Promise.resolve()
    active--
    return { name: 'Synthetic track', author: 'Synthetic creator', revision: requireFixture(reports.find(row => row.trackId === trackId)).revision, moderated: false }
  })
  mocks.marketplace.mockReturnValue({ readReviewMetadata })
  const result = await adminReviewHandler(get(), context)
  const body = result.jsonBody as { items: unknown[]; total: number }
  expect(result.status).toBe(200)
  expect(result.headers).toMatchObject({ 'Access-Control-Allow-Origin': ADMIN_ORIGIN })
  expect(body.total).toBe(9)
  expect(body.items).toHaveLength(9)
  expect(mocks.pendingAll).toHaveBeenCalledTimes(1)
  expect(readReviewMetadata).toHaveBeenCalledTimes(8)
  expect(maximumActive).toBeLessThanOrEqual(5)
})

it('paginates after global priority and monitoring filters while retaining full totals', async () => {
  const now = Date.now()
  const reports = Array.from({ length: 61 }, (_, index) => makeReport(`reporter-${index}`, {
    kind: 'track', trackId: digest(`course-${index}`), createdAt: now - 10000 + index, reason: index < 10 ? 'spam' : 'harassment',
  }))
  mocks.pendingAll.mockResolvedValue(reports)
  const readReviewMetadata = vi.fn(async () => undefined)
  mocks.marketplace.mockReturnValue({ readReviewMetadata })
  const request = { ...get(), query: new URLSearchParams({ page: '2', monitoring: '0' }) } as HttpRequest
  const attention = await adminReviewHandler(request, context)
  expect(attention).toMatchObject({ status: 200, jsonBody: { total: 61, needsReview: 51, page: 2, pageCount: 2,
    items: [{ id: moderationCaseId(requireFixture(reports[60])), priority: 'urgent' }] } })
  expect(readReviewMetadata).toHaveBeenCalledExactlyOnceWith(requireFixture(reports[60]).trackId)
  request.query.set('monitoring', '1')
  request.query.set('page', '99')
  const all = await adminReviewHandler(request, context)
  expect(all.jsonBody).toMatchObject({ total: 61, needsReview: 51, hasUrgent: true, page: 2, pageCount: 2 })
  expect(all.jsonBody?.items).toHaveLength(11)
  mocks.pendingAll.mockResolvedValue(reports.map((row, index) => index === 10
    ? { ...row, createdAt: now - 3 * 86_400_000, reason: 'spam' } : row))
  request.query.set('monitoring', '0')
  expect(await adminReviewHandler(request, context)).toMatchObject({
    jsonBody: { needsReview: 51, hasUrgent: true, items: [{ priority: 'review' }] },
  })
})
