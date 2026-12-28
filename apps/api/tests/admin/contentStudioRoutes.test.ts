import { afterEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { ADMIN_ORIGIN, authorizeModerator } from '../../src/admin/adminIdentity.js'
import { adminContentStudioHandler } from '../../src/admin/contentStudioRoutes.js'
import { deleteStudio, listStudio, readStudio, saveStudio } from '../../src/admin/contentStudioStore.js'
import { changeArtworkLifecycle, studioArtworkUsage } from '../../src/admin/studioArtworkLifecycle.js'
import { HttpError } from '../../src/http/http.js'
vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/admin/adminIdentity.js', async original => ({ ...(await original<typeof import('../../src/admin/adminIdentity.js')>()), authorizeModerator: vi.fn() }))
vi.mock('../../src/admin/contentStudioStore.js', () => ({ deleteStudio: vi.fn(), listStudio: vi.fn(), readStudio: vi.fn(), saveStudio: vi.fn(), publishStudio: vi.fn() }))
vi.mock('../../src/admin/studioArtworkLifecycle.js', () => ({ changeArtworkLifecycle: vi.fn(), studioArtworkUsage: vi.fn() }))
const context = { error: vi.fn() } as unknown as InvocationContext
const request = (method: string, body: unknown = {}, origin = ADMIN_ORIGIN) => ({ method, headers: new Headers({ origin }), query: new URLSearchParams(), text: async () => JSON.stringify(body) }) as unknown as HttpRequest
afterEach(() => vi.clearAllMocks())
it('requires the exact origin and owner authorization before accessing records', async () => {
  expect(await adminContentStudioHandler(request('GET', {}, 'https://evil.example'), context)).toMatchObject({ status: 403 })
  expect(authorizeModerator).not.toHaveBeenCalled()
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'Forbidden'))
  expect(await adminContentStudioHandler(request('GET'), context)).toMatchObject({ status: 403 })
  expect(listStudio).not.toHaveBeenCalled()
})
it('dispatches only supported actions and list summaries', async () => {
  vi.mocked(listStudio).mockResolvedValueOnce({ items: [] })
  expect(await adminContentStudioHandler(request('GET'), context)).toMatchObject({ status: 200, jsonBody: { items: [] } })
  expect(await adminContentStudioHandler(request('POST', { action: 'invalid' }), context)).toMatchObject({ status: 400 })
  expect(saveStudio).not.toHaveBeenCalled()
  vi.mocked(readStudio).mockRejectedValueOnce(new HttpError(400, 'Invalid revision'))
  expect(await adminContentStudioHandler(request('POST', { action: 'read', id: 'x', revision: 'bad' }), context)).toMatchObject({ status: 400 })
})
it('rejects extra action fields before touching storage', async () => {
  expect(await adminContentStudioHandler(request('POST', { action: 'read', id: 'x', revision: 'x', unexpected: true }), context)).toMatchObject({ status: 400 })
  expect(readStudio).not.toHaveBeenCalled()
})

it('rejects invalid cursors and forwards valid continuation tokens', async () => {
  const bad = request('GET')
  bad.query.append('cursor', 'x'.repeat(8193))
  expect(await adminContentStudioHandler(bad, context)).toMatchObject({ status: 400 })
  expect(listStudio).not.toHaveBeenCalled()
  const good = request('GET')
  good.query.append('cursor', 'opaque-token')
  vi.mocked(listStudio).mockResolvedValueOnce({ items: [], nextCursor: 'next' })
  expect(await adminContentStudioHandler(good, context)).toMatchObject({ status: 200, jsonBody: { items: [], nextCursor: 'next' } })
  expect(listStudio).toHaveBeenCalledWith('opaque-token')
})
it('bounds searches and forwards normalized terms and cursors', async () => {
  const bad = request('GET'); bad.query.set('search', 'x'.repeat(81))
  expect(await adminContentStudioHandler(bad, context)).toMatchObject({ status: 400 })
  const good = request('GET'); good.query.set('search', '  VINTAGE '); good.query.set('cursor', 'next')
  vi.mocked(listStudio).mockResolvedValueOnce({ items: [] })
  expect(await adminContentStudioHandler(good, context)).toMatchObject({ status: 200 })
  expect(listStudio).toHaveBeenCalledWith('next', 'vintage')
})

it('dispatches exact draft discard requests', async () => {
  expect(await adminContentStudioHandler(request('POST', { action: 'delete', id: 'x', revision: 'a'.repeat(64) }), context)).toMatchObject({ status: 200, jsonBody: { deleted: true } })
  expect(deleteStudio).toHaveBeenCalledWith('x', 'a'.repeat(64))
  expect(await adminContentStudioHandler(request('POST', { action: 'delete', id: 'x', revision: 'x', extra: true }), context)).toMatchObject({ status: 400 })
})

it('validates asset kind and forwards it with search and continuation', async () => {
  const valid = request('GET'); valid.query.set('kind', 'avatar'); valid.query.set('search', '  Nova '); valid.query.set('cursor', 'page')
  vi.mocked(listStudio).mockResolvedValueOnce({ items: [], nextCursor: 'next' })
  expect(await adminContentStudioHandler(valid, context)).toMatchObject({ status: 200, jsonBody: { items: [], nextCursor: 'next' } })
  expect(listStudio).toHaveBeenCalledWith('page', 'nova', 'avatar')
  for (const kinds of [[''], ['unknown'], ['avatar', 'reaction']]) {
    const invalid = request('GET'); for (const kind of kinds) invalid.query.append('kind', kind)
    expect(await adminContentStudioHandler(invalid, context)).toMatchObject({ status: 400 })
  }
  expect(listStudio).toHaveBeenCalledTimes(1)
})

it('gates lifecycle mutations on owner authorization and validates filtering and exact fields', async () => {
  const asset = { id: 'nova', revision: 'a'.repeat(64) }
  const action = { ...asset, action: 'trash' }
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'Forbidden'))
  expect(await adminContentStudioHandler(request('POST', action), context)).toMatchObject({ status: 403 })
  expect(await adminContentStudioHandler(request('POST', { ...action, confirmed: true }), context)).toMatchObject({ status: 400 })
  expect(changeArtworkLifecycle).not.toHaveBeenCalled()
  vi.mocked(changeArtworkLifecycle).mockRejectedValueOnce(new HttpError(409, 'Artwork is used.'))
  expect(await adminContentStudioHandler(request('POST', action), context)).toMatchObject({ status: 409 })
  expect(changeArtworkLifecycle).toHaveBeenCalledExactlyOnceWith(asset.id, asset.revision, 'trash')
  const browse = request('GET')
  browse.query.set('lifecycle', 'all')
  await adminContentStudioHandler(browse, context)
  expect(listStudio).toHaveBeenCalledExactlyOnceWith(undefined, undefined, undefined, 'all')
  browse.query.append('lifecycle', 'archived')
  expect(await adminContentStudioHandler(browse, context)).toMatchObject({ status: 400 })
  await adminContentStudioHandler(request('POST', { ...asset, action: 'usage' }), context)
  expect(studioArtworkUsage).toHaveBeenCalledExactlyOnceWith(asset.id, asset.revision)
})
