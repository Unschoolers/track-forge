import { afterEach, expect, it, vi } from 'vitest'
import type { HttpRequest } from '@azure/functions'
import { adminMarketHandler, ADMIN_ORIGIN } from '../../src/admin/adminMarketRoutes.js'
const mocks = vi.hoisted(() => ({ authorize: vi.fn(), market: vi.fn() }))
vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/admin/adminIdentity.js', () => ({ ADMIN_ORIGIN: 'https://unschoolers.github.io', authorizeModerator: mocks.authorize }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({}) }))
vi.mock('../../src/marketplace/trackMarketplace.js', () => ({ cosmosTrackMarketplace: mocks.market }))
vi.mock('../../src/tracks/trackBackup.js', () => ({ MAX_TRACK_BYTES: 1000 }))
vi.mock('../../src/infrastructure/compressedContent.js', () => ({ decodeContent: vi.fn(() => '{"track":true}') }))
const context = { error: vi.fn() } as never
function request(method: string, body = '', url = 'https://api.test/api/trackforge/admin/market') {
  return { method, url, headers: new Headers({ origin: ADMIN_ORIGIN }), text: async () => body } as unknown as HttpRequest
}
afterEach(() => vi.clearAllMocks())

it('authenticates and returns a paginated metadata projection for listing/search', async () => {
  const list = vi.fn().mockResolvedValue({ rows: [{ trackId: 'id', revision: 'rev', name: 'Harbor', author: 'Driver', publishedAt: 1, kind: 'public-track', score: 2 }] })
  mocks.market.mockReturnValue({ list })
  const result = await adminMarketHandler(request('POST', JSON.stringify({ action: 'list', q: 'harbor', cursor: 'page2' })), context)
  expect(result.status).toBe(200)
  expect(list).toHaveBeenCalledWith('page2', 'new', 'harbor')
  expect(result.jsonBody).toMatchObject({ items: [{ name: 'Harbor', score: 2 }] })
  expect(JSON.stringify(result.jsonBody)).not.toContain('payload')
  expect(mocks.authorize).toHaveBeenCalledOnce()
})

it('accepts an 8192 character cursor even when JSON escaping expands its request body', async () => {
  const cursor = '\u0000'.repeat(8192)
  const list = vi.fn().mockResolvedValue({ rows: [] })
  mocks.market.mockReturnValue({ list })
  const raw = JSON.stringify({ action: 'list', cursor })
  expect(raw.length).toBeGreaterThan(8192)
  expect((await adminMarketHandler(request('POST', raw), context)).status).toBe(200)
  expect(list).toHaveBeenCalledWith(cursor, 'new', '')
})

it('rejects an admin cursor beyond the shared cursor limit before querying', async () => {
  const list = vi.fn()
  mocks.market.mockReturnValue({ list })
  const result = await adminMarketHandler(request('POST', JSON.stringify({ action: 'list', cursor: 'x'.repeat(8193) })), context)
  expect(result.status).toBe(400)
  expect(list).not.toHaveBeenCalled()
})

it('returns content only for the exact current revision', async () => {
  mocks.market.mockReturnValue({ read: vi.fn().mockResolvedValue({ trackId: 'id', revision: 'rev', name: 'Harbor', author: 'Driver', payload: {} }) })
  const result = await adminMarketHandler(request('POST', JSON.stringify({ action: 'inspect', trackId: 'id', revision: 'rev' })), context)
  expect(result.status).toBe(200)
  expect(result.jsonBody).toMatchObject({ content: '{"track":true}' })
  mocks.market.mockReturnValue({ read: vi.fn().mockResolvedValue({ revision: 'changed' }) })
  expect((await adminMarketHandler(request('POST', JSON.stringify({ action: 'inspect', trackId: 'id', revision: 'rev' })), context)).status).toBe(409)
})

it('rejects requests from other origins before authorization', async () => {
  const req = request('GET')
  ;(req.headers as Headers).set('origin', 'https://evil.test')
  expect((await adminMarketHandler(req, context)).status).toBe(403)
  expect(mocks.authorize).not.toHaveBeenCalled()
})
