import { afterEach, expect, it, vi } from 'vitest'
import { testContext, testRequest } from '../httpScenario.js'
import { ADMIN_ORIGIN, authorizeModerator } from '../../src/admin/adminIdentity.js'
import { adminActionHistoryHandler } from '../../src/admin/adminActionHistoryRoutes.js'
import { recordAdminAction } from '../../src/admin/adminActionHistory.js'
import { HttpError } from '../../src/http/http.js'
import { requireFixture } from '../../../../tests/fixtures/requireFixture.js'

const { create, query } = vi.hoisted(() => ({ create: vi.fn(), query: vi.fn() }))
vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/admin/adminIdentity.js', () => ({ ADMIN_ORIGIN: 'https://unschoolers.github.io', authorizeModerator: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({ databaseId: 'test' }) }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: () => ({ items: { create, query } }) }))
afterEach(() => vi.resetAllMocks())

function request(body: unknown, origin = ADMIN_ORIGIN) {
  return testRequest('POST', { json: body, headers: { origin } })
}

it('authorizes requests and rejects invalid or oversize filters before querying', async () => {
  const context = testContext()
  expect(await adminActionHistoryHandler(request({}, 'https://other.example'), context)).toMatchObject({ status: 403 })
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'Administrator access required.'))
  expect(await adminActionHistoryHandler(request({}), context)).toMatchObject({ status: 403 })
  for (const body of [{ category: 'unknown' }, { search: 'X'.repeat(81) }, { cursor: 'unexpected-parameter' }, { other: 1 }]) {
    expect(await adminActionHistoryHandler(request(body), context)).toMatchObject({ status: 400 })
  }
  expect(query).not.toHaveBeenCalled()
})

it('projects only fixed action and time, dedupes operation retries, and logs exhausted writes', async () => {
  const context = testContext()
  const at = Date.now()
  create.mockResolvedValueOnce({}).mockRejectedValueOnce({ code: 409 }).mockRejectedValueOnce(new Error('private-storage-error'))
  await recordAdminAction(context, 'gift-issued', ['private-recipient-id', 'private-receipt'], at)
  await recordAdminAction(context, 'gift-issued', ['private-recipient-id', 'private-receipt'], at)
  const document = requireFixture(create.mock.calls[0])[0]
  expect(create.mock.calls[1]).toEqual([document])
  expect(document).toEqual({ id: expect.stringMatching(/^[a-f0-9]{64}$/), action: 'gift-issued', at,
    sortKey: expect.stringMatching(/^\d{16}:[a-f0-9]{64}$/), userId: 'admin-action-history-v1', ttl: 90 * 86400 })
  expect(JSON.stringify(document)).not.toContain('private')
  expect(context.error).not.toHaveBeenCalled()
  await expect(recordAdminAction(context, 'gift-issued', ['different-operation'], at)).resolves.toBeUndefined()
  expect(context.error).toHaveBeenCalledOnce()
  expect(vi.mocked(context.error).mock.calls.flat().join()).not.toContain('private-storage-error')
})

it('reads one filtered partition and uses a strict chronological continuation without exposing source fields', async () => {
  const at = Date.now()
  const rows = Array.from({ length: 26 }, (_, index) => ({
    at: at - index, action: 'gift-revoked',
    sortKey: `${String(at - index).padStart(16, '0')}:${'c'.repeat(64)}`, extra: 'private',
  }))
  let pages = [[], rows.slice(0, 13), rows.slice(13)]
  const iterator = { hasMoreResults: () => pages.length > 0, fetchNext: async () => ({ resources: pages.shift() }) }
  query.mockReturnValue(iterator)
  const context = testContext()
  const result = await adminActionHistoryHandler(request({ category: 'Gift', search: ' revoke  gift ' }), context)
  const cursor = requireFixture(rows[24]).sortKey
  expect(result.status).toBe(200)
  expect(result.jsonBody).toEqual({ items: rows.slice(0, 25).map(({ at, action }) => ({ at, action })), cursor })
  expect(query).toHaveBeenLastCalledWith(expect.objectContaining({
    query: expect.stringContaining('ORDER BY c.sortKey DESC'),
    parameters: expect.arrayContaining([{ name: '@actions', value: ['gift-revoked'] }]),
  }), { partitionKey: 'admin-action-history-v1', maxItemCount: 26 })
  pages = [rows.slice(25)]
  await expect(adminActionHistoryHandler(request({ category: 'Gift', search: 'revoke gift', cursor }), context))
    .resolves.toMatchObject({ jsonBody: { items: [{ at: at - 25, action: 'gift-revoked' }] } })
  expect(query).toHaveBeenLastCalledWith(expect.objectContaining({
    query: expect.stringContaining('c.sortKey < @cursor'),
    parameters: expect.arrayContaining([{ name: '@cursor', value: cursor }]),
  }), expect.anything())
})
