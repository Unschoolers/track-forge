import { afterEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { ADMIN_ORIGIN, authorizeModerator } from '../../src/admin/adminIdentity.js'
import { adminRacersHandler, racerArtworkHandler } from '../../src/admin/racerRoutes.js'
import { deleteRacer, listRacers, readRacer, releasedArtwork, releasedScenes, saveRacer } from '../../src/admin/racerStore.js'
import { HttpError } from '../../src/http/http.js'
vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/admin/adminIdentity.js', async original => ({ ...(await original<typeof import('../../src/admin/adminIdentity.js')>()), authorizeModerator: vi.fn() }))
vi.mock('../../src/admin/racerStore.js', () => ({ deleteRacer: vi.fn(), listRacers: vi.fn(), readRacer: vi.fn(), saveRacer: vi.fn(), publishRacer: vi.fn(), releasedArtwork: vi.fn(), releasedScenes: vi.fn() }))
const context = { error: vi.fn() } as unknown as InvocationContext
const request = (method: string, body: unknown = {}, origin = ADMIN_ORIGIN) => ({ method, headers: new Headers({ origin }), query: new URLSearchParams(), text: async () => JSON.stringify(body) }) as unknown as HttpRequest
afterEach(() => vi.clearAllMocks())
it('enforces owner and origin before accessing the catalog', async () => {
  expect(await adminRacersHandler(request('GET', {}, 'https://evil.example'), context)).toMatchObject({ status: 403 })
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'Forbidden'))
  expect(await adminRacersHandler(request('GET'), context)).toMatchObject({ status: 403 })
  expect(listRacers).not.toHaveBeenCalled()
})
it('validates actions and forwards bounded cursors', async () => {
  expect(await adminRacersHandler(request('POST', { action: 'read', id: 'x', revision: 'x', extra: true }), context)).toMatchObject({ status: 400 })
  expect(readRacer).not.toHaveBeenCalled()
  expect(saveRacer).not.toHaveBeenCalled()
  const req = request('GET'); req.query.set('cursor', 'next')
  vi.mocked(listRacers).mockResolvedValueOnce({ items: [] })
  expect(await adminRacersHandler(req, context)).toMatchObject({ status: 200 })
  expect(listRacers).toHaveBeenCalledWith('next')
})
it('returns actual released bytes with immutable caching and denies unreleased art', async () => {
  const req = { params: { id: 'test', revision: 'rev', slot: 'common' } } as unknown as HttpRequest
  vi.mocked(releasedArtwork).mockRejectedValueOnce(new HttpError(404, 'Artwork not found.')).mockResolvedValueOnce('data:image/png;base64,YWJj')
  expect(await racerArtworkHandler(req, context)).toMatchObject({ status: 404 })
  expect(await racerArtworkHandler(req, context)).toMatchObject({ status: 200, body: Buffer.from('abc'), headers: { 'Cache-Control': 'public, max-age=31536000, immutable' } })
})

it('deletes only through the owner route and returns a confirmation', async () => {
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'Forbidden'))
  const body = { action: 'delete', id: 'racer-one', revision: 'a'.repeat(64) }
  expect(await adminRacersHandler(request('POST', body), context)).toMatchObject({ status: 403 })
  expect(deleteRacer).not.toHaveBeenCalled()
  expect(await adminRacersHandler(request('POST', body), context)).toMatchObject({ status: 200, jsonBody: { deleted: true } })
  expect(deleteRacer).toHaveBeenCalledWith(body.id, body.revision)
})

it('serves immutable public scenes only after release', async () => {
  const req = { params: { id: 'test', revision: 'rev', slot: 'scenes' } } as unknown as HttpRequest
  vi.mocked(releasedScenes).mockRejectedValueOnce(new HttpError(404, 'Artwork not found.'))
    .mockResolvedValueOnce({ Common: { background: 'hearth' } })
  expect(await racerArtworkHandler(req, context)).toMatchObject({ status: 404 })
  expect(await racerArtworkHandler(req, context)).toMatchObject({ status: 200,
    jsonBody: { Common: { background: 'hearth' } }, headers: { 'Cache-Control': 'public, max-age=31536000, immutable', 'Access-Control-Allow-Origin': '*' } })
  expect(releasedArtwork).not.toHaveBeenCalled()
})
