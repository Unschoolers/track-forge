import { testContext, testRequest } from '../httpScenario.js'
import { afterEach, expect, it, vi } from 'vitest'
import type { HttpRequest } from '@azure/functions'
import { HttpError } from '../../src/http/http.js'
import { encodeContent } from '../../src/infrastructure/compressedContent.js'
import { digest } from '../../src/tracks/trackBackup.js'
import { marketplaceHandler, reviewCommunityReport } from '../../src/marketplace/trackMarketplaceRoutes.js'
import { getConfig } from '../../src/infrastructure/config.js'
import { gameUser, registeredGameUser } from '../../src/auth/auth.js'
import { cosmosTrackMarketplace } from '../../src/marketplace/trackMarketplace.js'
import { registeredPlayerName } from '../../src/auth/playerNames.js'
import { cosmosPublicContentSafety } from '../../src/moderation/publicContentSafety.js'
import { app } from '@azure/functions'
vi.mock('../../src/moderation/publicContentSafety.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/moderation/publicContentSafety.js')>()
  return { ...actual, cosmosPublicContentSafety: vi.fn(() => ({ blocked: vi.fn(async () => []), suspended: vi.fn(async () => false),
    suspendedAmong: vi.fn(async () => new Set<string>()), setBlock: vi.fn(), report: vi.fn() })) }
})

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: vi.fn() }))
vi.mock('../../src/auth/auth.js', () => { const gameUser = vi.fn(); return { gameUser, registeredGameUser: vi.fn((...args: unknown[]) => gameUser(...args)) } })
vi.mock('../../src/marketplace/trackMarketplace.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/marketplace/trackMarketplace.js')>()
  return { ...actual, cosmosTrackMarketplace: vi.fn() }
})
vi.mock('../../src/auth/playerNames.js', () => ({ registeredPlayerName: vi.fn() }))
vi.mock('../../src/tracks/publicationValidation.js', () => ({ validatePublication: vi.fn(async () => ({ valid: true,
  track: { id: 'validated-track-id', name: 'Harbor' }, signatureVerified: true, creatorGhostVerified: true })) }))
const operatorRoute = vi.mocked(app.http).mock.calls.find(([name]) => name === 'trackForgeCommunityReview')?.[1]
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })

const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' }
function request(method: string, text = '', params: Record<string, string> = {}): HttpRequest {
  return testRequest(method, { rawBody: text, params })
}
const context = testContext()

it('requires authentication before marketplace storage, even for public browse', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(gameUser).mockRejectedValue(new HttpError(401, 'Google sign-in required.'))
  const result = await marketplaceHandler('list')(request('GET'), context)
  expect(result.status).toBe(401)
  expect(cosmosTrackMarketplace).not.toHaveBeenCalled()
})

it('uses the shared marketplace cursor limit for player catalog queries', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(gameUser).mockResolvedValue('verified-subject')
  const storeList = vi.fn(async () => ({ rows: [] }))
  vi.mocked(cosmosTrackMarketplace).mockReturnValue({ publish: vi.fn(), list: storeList, read: vi.fn(), readVote: vi.fn(), vote: vi.fn(), unpublish: vi.fn() })
  const tooLong = request('GET')
  tooLong.query.set('cursor', 'x'.repeat(8193))
  expect((await marketplaceHandler('list')(tooLong, context)).status).toBe(400)
  expect(storeList).not.toHaveBeenCalled()
  const withinLimit = request('GET')
  const cursor = '\u0000'.repeat(8192)
  withinLimit.query.set('cursor', cursor)
  const result = await marketplaceHandler('list')(withinLimit, context)
  expect(result.status).toBe(200)
  expect(storeList).toHaveBeenCalledWith(cursor, 'new', '', {})
})

it('uses verified auth identity rather than body userId and returns owned status', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(gameUser).mockResolvedValue('verified-subject')
  vi.mocked(registeredPlayerName).mockResolvedValue('Account Name')
  const raw = JSON.stringify({ track: { id: 'local-1', name: 'Harbor' } })
  const row = { id: 'published', trackId: 'a'.repeat(64), userId: 'verified-subject', localTrackId: 'local-1', kind: 'public-track',
    revision: (await import('../../src/tracks/trackBackup.js')).digest(raw), name: 'Harbor', author: 'Account Name', authorVerified: false, publishedAt: 1, payload: { encoding: 'gzip-base64-v1', data: '', bytes: 1 } }
  const publish = vi.fn(async (_user: string, _trackId: string, _content: string, _publication: unknown) => row)
  vi.mocked(cosmosTrackMarketplace).mockReturnValue({ publish, list: vi.fn(), read: vi.fn(), readVote: vi.fn(), vote: vi.fn(), unpublish: vi.fn() })
  const body = JSON.stringify({ userId: 'spoofed-subject', localTrackId: 'local-1', content: raw, policyVersion: '2026-12-03' })
  const result = await marketplaceHandler('publish')(request('POST', body), context)
  expect(result.status).toBe(200)
  expect(publish).toHaveBeenCalledWith('verified-subject', 'local-1', expect.any(String), expect.objectContaining({
    author: expect.any(String), authorVerified: expect.any(Boolean), now: expect.any(Number), preview: undefined,
    discovery: expect.objectContaining({ name: 'Harbor' }),
  }))
  expect((result.jsonBody as { isOwner: boolean }).isOwner).toBe(true)
})

it('routes signed-in DELETE unpublish and advertises it in preflight', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(gameUser).mockResolvedValue('verified-subject')
  const unpublish = vi.fn(async () => undefined)
  vi.mocked(cosmosTrackMarketplace).mockReturnValue({ publish: vi.fn(), list: vi.fn(), read: vi.fn(), readVote: vi.fn(), vote: vi.fn(), unpublish })
  const id = 'a'.repeat(64)
  const result = await marketplaceHandler('unpublish')(request('DELETE', '', { trackId: id }), context)
  expect(result.status).toBe(204)
  expect(unpublish).toHaveBeenCalledWith('verified-subject', id)

  vi.stubEnv('TRACKFORGE_ALLOWED_ORIGINS', 'https://trackforge.local')
  const preflight = request('OPTIONS')
  preflight.headers.set('origin', 'https://trackforge.local')
  const options = await marketplaceHandler('unpublish')(preflight, context)
  expect(options.status).toBe(204)
  expect(options.headers?.['Access-Control-Allow-Methods']).toContain('DELETE')
})

it('accepts absolute vote values only from the authenticated account', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(gameUser).mockResolvedValue('voter')
  const trackId = 'a'.repeat(64), revision = 'b'.repeat(64)
  const vote = vi.fn(async () => ({ id: 'published' as const, trackId, revision, name: 'Harbor', author: 'Creator', authorVerified: true,
    userId: 'owner', localTrackId: 'local', kind: 'public-track' as const, publishedAt: 1, score: 1,
    payload: { encoding: 'gzip-base64-v1' as const, data: '', bytes: 1 } }))
  vi.mocked(cosmosTrackMarketplace).mockReturnValue({ publish: vi.fn(), list: vi.fn(), read: async () => ({ id: 'published', trackId, revision, name: 'Harbor', author: 'Creator', authorVerified: true, userId: 'owner', localTrackId: 'local', kind: 'public-track', publishedAt: 1, payload: { encoding: 'gzip-base64-v1', data: '', bytes: 1 } }), readVote: vi.fn(), unpublish: vi.fn(), vote })
  const result = await marketplaceHandler('vote')(request('POST', JSON.stringify({ userId: 'spoofed', revision, value: 1 }), { trackId }), context)
  expect(result.status).toBe(200)
  expect(vote).toHaveBeenCalledWith('voter', trackId, revision, 1, expect.any(Function))
  expect(result.jsonBody).toMatchObject({ score: 1, myVote: 1 })
  expect((await marketplaceHandler('vote')(request('POST', JSON.stringify({ revision, value: 100 }), { trackId }), context)).status).toBe(400)
  expect(vote).toHaveBeenCalledTimes(1)
})

it('registers an operator-only review route and reports a server-owned author', async () => {
  expect(operatorRoute)
    .toMatchObject({ authLevel: 'function', methods: ['GET', 'POST'], route: 'trackforge/community/review' })
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(gameUser).mockResolvedValue('123')
  const trackId = 'a'.repeat(64), revision = 'b'.repeat(64)
  const row = { id: 'published' as const, trackId, revision, name: 'Harbor', author: 'Creator', authorVerified: true,
    userId: '456', localTrackId: 'local', kind: 'public-track' as const, publishedAt: 1,
    payload: { encoding: 'gzip-base64-v1' as const, data: '', bytes: 1 } }
  const safety = cosmosPublicContentSafety(config)
  vi.mocked(cosmosPublicContentSafety).mockReturnValueOnce(safety)
  vi.mocked(cosmosTrackMarketplace).mockReturnValue({ publish: vi.fn(), list: vi.fn(), read: async () => row, readVote: vi.fn(), unpublish: vi.fn(), vote: vi.fn() })
  const result = await marketplaceHandler('report')(request('POST', JSON.stringify({ kind: 'creator', revision, reason: 'spam' }), { trackId }), context)
  expect(result.status).toBe(204)
  expect(safety.report).toHaveBeenCalledWith('123', trackId, expect.stringMatching(/^[a-f0-9]{64}$/), { kind: 'creator', revision, reason: 'spam' }, expect.any(Number))
})

it('reserves a moderation decision before attempting a takedown, and releases it if the revision changed', async () => {
  vi.mocked(getConfig).mockReturnValue(config)
  const trackId = 'a'.repeat(64), revision = 'b'.repeat(64), reportId = 'c'.repeat(64)
  type Report = import('../../src/moderation/publicContentSafety.js').Report
  let row: Report = {
    id: reportId, userId: '123', trackId, revision, creatorKey: 'd'.repeat(64), createdAt: 1,
    type: 'public-content-report', kind: 'track', reason: 'spam', review: 'pending', _etag: 'initial',
  }
  const state = vi.fn(async (_old: Report, patch: Pick<Report, 'review' | 'requestedReview'>) => {
    const { requestedReview: _previous, ...base } = row
    row = { ...base, ...patch, _etag: String(state.mock.calls.length) }
  })
  const safety = { ...cosmosPublicContentSafety(config), reviewState: state, byId: async () => row }
  vi.mocked(cosmosPublicContentSafety).mockReturnValue(safety)
  const hide = vi.fn(async () => {
    expect(row.requestedReview).toBe('track-hidden')
    throw new HttpError(409, 'Publication changed.')
  })
  vi.mocked(cosmosTrackMarketplace).mockReturnValue({ publish: vi.fn(), list: vi.fn(), read: vi.fn(), readVote: vi.fn(), unpublish: vi.fn(), vote: vi.fn(), hide })
  if (!operatorRoute) throw new Error('Missing registered community review handler.')
  const result = await operatorRoute.handler(request('POST', JSON.stringify({ reporter: '123', reportId, action: 'track-hidden' })), context)
  expect(result.status).toBe(409)
  expect(hide).toHaveBeenCalledWith(trackId, revision)
  expect(row.requestedReview).toBeUndefined()
  expect(row.review).toBe('pending')
})


it('rejects guest publishing before marketplace storage', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(registeredGameUser).mockRejectedValueOnce(new HttpError(403, 'Secure your account.'))
  expect((await marketplaceHandler('publish')(request('POST', '{}'), context)).status).toBe(403)
  expect(cosmosTrackMarketplace).not.toHaveBeenCalled()
})

it.each(['123', 'guest_0123456789abcdef0123456789abcdef'])(
  'inspects and resolves stored reports for stable player ID %s', async reporter => {
    const content = 'synthetic track export'
    const trackId = digest('track'), revision = digest(content), reportId = digest('report')
    type Report = import('../../src/moderation/publicContentSafety.js').Report
    let row: Report = {
      id: reportId, userId: reporter, trackId, revision, creatorKey: digest('creator'), createdAt: 1,
      type: 'public-content-report', kind: 'track', reason: 'spam', review: 'pending', _etag: 'initial',
    }
    const byId = vi.fn(async (userId: string, id: string) => userId === row.userId && id === row.id ? row : undefined)
    const reviewState = vi.fn(async (_old: Report, patch: Pick<Report, 'review' | 'requestedReview'>) => {
      const { requestedReview: _previous, ...base } = row
      row = { ...base, ...patch, _etag: 'updated' }
    })
    const safety = { ...cosmosPublicContentSafety(config), byId, reviewState }
    vi.mocked(cosmosPublicContentSafety).mockReturnValue(safety)
    const read = vi.fn(async () => ({
      id: 'published' as const, trackId, revision, name: 'Harbor', author: 'Creator', authorVerified: true,
      userId: '456', localTrackId: 'local', kind: 'public-track' as const, publishedAt: 1,
      payload: encodeContent(content, 1024),
    }))
    const hide = vi.fn(async () => undefined)
    vi.mocked(cosmosTrackMarketplace).mockReturnValue({
      publish: vi.fn(), list: vi.fn(), read, readVote: vi.fn(), unpublish: vi.fn(), vote: vi.fn(), hide,
    })
    const address = { reporter, reportId }
    const inspection = await reviewCommunityReport(config, { ...address, action: 'inspect' })
    expect(inspection.status).toBe(200)
    expect(inspection.jsonBody).toEqual({ trackId, revision, content })
    const decision = await reviewCommunityReport(config, { ...address, action: 'track-hidden' })
    expect(decision.status).toBe(204)
    expect(byId).toHaveBeenCalledWith(reporter, reportId)
    expect(hide).toHaveBeenCalledWith(trackId, revision)
    expect(row.review).toBe('track-hidden')
    expect((await reviewCommunityReport(config, { ...address, action: 'track-hidden' })).status).toBe(204)
    expect(hide).toHaveBeenCalledTimes(1)
  },
)

it.each([undefined, 123, '', 'guest_abc', 'guest_0123456789ABCDEF0123456789ABCDEF', '123x', '1'.repeat(129)])(
  'rejects malformed reporter identity %s before reading a report', async reporter => {
    const byId = vi.fn()
    vi.mocked(cosmosPublicContentSafety).mockReturnValue({ ...cosmosPublicContentSafety(config), byId })
    await expect(reviewCommunityReport(config, { reporter, reportId: digest('report'), action: 'inspect' }))
      .rejects.toMatchObject({ status: 400 })
    expect(byId).not.toHaveBeenCalled()
  },
)
