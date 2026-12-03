import { afterEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { HttpError } from './http.js'
import { marketplaceHandler } from './trackMarketplaceRoutes.js'
import { getConfig } from './config.js'
import { gameUser } from './auth.js'
import { cosmosTrackMarketplace } from './trackMarketplace.js'
import { registeredPlayerName } from './playerNames.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('./config.js', () => ({ getConfig: vi.fn() }))
vi.mock('./auth.js', () => ({ gameUser: vi.fn() }))
vi.mock('./trackMarketplace.js', async importOriginal => {
  const actual = await importOriginal<typeof import('./trackMarketplace.js')>()
  return { ...actual, cosmosTrackMarketplace: vi.fn() }
})
vi.mock('./playerNames.js', () => ({ registeredPlayerName: vi.fn() }))
vi.mock('./publicationValidation.js', () => ({ validatePublication: vi.fn(async () => ({ valid: true, signatureVerified: true, creatorGhostVerified: true })) }))
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })

const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' }
function request(method: string, text = '', params: Record<string, string> = {}): HttpRequest {
  return { method, headers: new Headers(), params, query: new URLSearchParams(), text: async () => text } as unknown as HttpRequest
}
const context = { error: vi.fn() } as unknown as InvocationContext

it('requires authentication before marketplace storage, even for public browse', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(gameUser).mockRejectedValue(new HttpError(401, 'Google sign-in required.'))
  const result = await marketplaceHandler('list')(request('GET'), context)
  expect(result.status).toBe(401)
  expect(cosmosTrackMarketplace).not.toHaveBeenCalled()
})

it('uses verified auth identity rather than body userId and returns owned status', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(gameUser).mockResolvedValue('verified-subject')
  vi.mocked(registeredPlayerName).mockResolvedValue('Account Name')
  const raw = JSON.stringify({ track: { id: 'local-1', name: 'Harbor' } })
  const row = { id: 'published', trackId: 'a'.repeat(64), userId: 'verified-subject', localTrackId: 'local-1', kind: 'public-track',
    revision: (await import('./trackBackup.js')).digest(raw), name: 'Harbor', author: 'Account Name', authorVerified: false, publishedAt: 1, payload: { encoding: 'gzip-base64-v1', data: '', bytes: 1 } }
  const publish = vi.fn(async (_user: string, _trackId: string, _content: string, _author: string, _verified: boolean, _now: number) => row)
  vi.mocked(cosmosTrackMarketplace).mockReturnValue({ publish, list: vi.fn(), read: vi.fn(), readVote: vi.fn(), vote: vi.fn(), unpublish: vi.fn() })
  const body = JSON.stringify({ userId: 'spoofed-subject', localTrackId: 'local-1', content: raw })
  const result = await marketplaceHandler('publish')(request('POST', body), context)
  expect(result.status).toBe(200)
  expect(publish).toHaveBeenCalledWith('verified-subject', 'local-1', expect.any(String), expect.any(String), expect.any(Boolean), expect.any(Number), undefined)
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
  vi.mocked(cosmosTrackMarketplace).mockReturnValue({ publish: vi.fn(), list: vi.fn(), read: vi.fn(), readVote: vi.fn(), unpublish: vi.fn(), vote })
  const result = await marketplaceHandler('vote')(request('POST', JSON.stringify({ userId: 'spoofed', revision, value: 1 }), { trackId }), context)
  expect(result.status).toBe(200)
  expect(vote).toHaveBeenCalledWith('voter', trackId, revision, 1)
  expect(result.jsonBody).toMatchObject({ score: 1, myVote: 1 })
  expect((await marketplaceHandler('vote')(request('POST', JSON.stringify({ revision, value: 100 }), { trackId }), context)).status).toBe(400)
  expect(vote).toHaveBeenCalledTimes(1)
})
