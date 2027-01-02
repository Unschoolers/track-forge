import { testContext, testRequest } from '../httpScenario.js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PODIUM_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import { ADMIN_ORIGIN, authorizeModerator } from '../../src/admin/adminIdentity.js'
import { adminGiftCatalogHandler } from '../../src/admin/adminGiftCatalogRoutes.js'
import { readGiftCatalog } from '../../src/progression/giftCatalogStore.js'
import { getConfig } from '../../src/infrastructure/config.js'
import { HttpError } from '../../src/http/http.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/admin/adminIdentity.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../../src/admin/adminIdentity.js')>()), authorizeModerator: vi.fn(),
}))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: vi.fn(() => ({ endpoint: 'test' })) }))
vi.mock('../../src/progression/giftCatalogStore.js', () => ({ readGiftCatalog: vi.fn() }))
const context = testContext()
const request = (query = '', origin = ADMIN_ORIGIN) => testRequest('GET', { headers: { origin }, query })

beforeEach(() => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(readGiftCatalog).mockResolvedValue({ candidates: [], released: [] })
})
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })

it('authorizes the owner before discovering any release evidence', async () => {
  expect(await adminGiftCatalogHandler(request('', 'https://evil.example'), context)).toMatchObject({ status: 403 })
  expect(authorizeModerator).not.toHaveBeenCalled()
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'Forbidden'))
  expect(await adminGiftCatalogHandler(request(), context)).toMatchObject({ status: 403 })
  expect(readGiftCatalog).not.toHaveBeenCalled()
})

it('validates the week cursor and returns the bounded catalog', async () => {
  expect(await adminGiftCatalogHandler(request('beforeWeek=bad'), context)).toMatchObject({ status: 400 })
  expect(readGiftCatalog).not.toHaveBeenCalled()
  expect(await adminGiftCatalogHandler(request(`beforeWeek=${PODIUM_CUP_START}`), context))
    .toMatchObject({ status: 200, jsonBody: { candidates: [], released: [] } })
  expect(readGiftCatalog).toHaveBeenCalledWith(getConfig(), expect.any(Number), PODIUM_CUP_START)
})
