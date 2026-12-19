import type { HttpRequest, InvocationContext } from '@azure/functions'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { gameUser } from '../../src/auth/auth.js'
import { vehicleSkinCatalogHandler } from '../../src/cups/vehicleSkinCatalogRoute.js'
import { HttpError } from '../../src/http/http.js'

const db = vi.hoisted(() => ({ query: vi.fn(), fetchNext: vi.fn() }))
vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/auth/auth.js', () => ({ gameUser: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({ googleClientId: 'game' }) }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: () => ({ items: { query: db.query } }) }))

function request(cursor = '', method = 'GET') {
  return vehicleSkinCatalogHandler({ method, headers: new Headers(), query: new URLSearchParams(cursor) } as HttpRequest,
    { error: vi.fn() } as unknown as InvocationContext)
}
beforeEach(() => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID', 'admin')
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_SUB', '111')
  vi.mocked(gameUser).mockResolvedValue('111')
  db.query.mockReturnValue({ fetchNext: db.fetchNext })
})
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks() })

it('requires the authenticated game owner before touching the catalog', async () => {
  vi.mocked(gameUser).mockRejectedValueOnce(new HttpError(401, 'Sign in required.')).mockResolvedValueOnce('222')
  expect((await request()).status).toBe(401)
  expect((await request()).status).toBe(403)
  expect(gameUser).toHaveBeenCalledWith(expect.anything(), 'game')
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_SUB', '')
  expect((await request()).status).toBe(403)
  expect(db.query).not.toHaveBeenCalled()
})

it('rejects invalid methods and malformed cursors without database reads', async () => {
  expect((await request('', 'OPTIONS')).status).toBe(204)
  expect((await request('', 'POST')).status).toBe(405)
  expect(gameUser).not.toHaveBeenCalled()
  expect((await request('cursor=a&cursor=b')).status).toBe(400)
  expect((await request(`cursor=${'x'.repeat(8193)}`)).status).toBe(400)
  expect(db.query).not.toHaveBeenCalled()
})

it('returns only compact newest Legendary upload identities and forwards the cursor in the Studio partition', async () => {
  const item = { kind: 'vehicle-skin', car: 'red', id: 'red:firebird', label: 'Firebird', state: 'published',
    revision: 'a'.repeat(64), updatedAt: 5, publishedAt: 5, rarity: 'Legendary' }
  db.fetchNext.mockResolvedValueOnce({ resources: [
    item, { ...item, revision: 'b'.repeat(64), publishedAt: 4 },
    { ...item, id: 'red:unreleased', state: 'draft' }, { ...item, id: 'red:rare', rarity: 'Rare' },
  ], continuationToken: 'next' })
  const page = await request('cursor=one')
  expect(page.jsonBody).toEqual({ items: [{ id: `studio:red:firebird@${item.revision}`, label: 'Firebird' }], nextCursor: 'next' })
  expect(page).toMatchObject({ status: 200, headers: { 'Cache-Control': 'no-store' } })
  const [spec, options] = db.query.mock.calls[0] ?? []
  expect(options).toMatchObject({ partitionKey: 'admin-content-studio-v1', maxItemCount: 50, continuationToken: 'one' })
  expect(spec.query).toContain("artwork.type = 'upload'")
  expect(spec.query).toContain("state = 'published'")
  expect(spec.query).toContain('ORDER BY c.record.publishedAt DESC')
  expect(spec.query).not.toMatch(/thumbnail|dataUrl|paintMask/)
})
