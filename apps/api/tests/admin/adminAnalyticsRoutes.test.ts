import { afterEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { adminActivity, adminAnalyticsHandler } from '../../src/admin/adminAnalyticsRoutes.js'
import { ADMIN_ORIGIN } from '../../src/admin/adminIdentity.js'
import { authorizeModerator } from '../../src/admin/adminIdentity.js'
import { activePlayerActivity } from '../../src/auth/playerPresence.js'
vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/admin/adminIdentity.js', async importOriginal => ({ ...(await importOriginal<typeof import('../../src/admin/adminIdentity.js')>()), authorizeModerator: vi.fn() }))
vi.mock('../../src/auth/playerPresence.js', () => ({ activePlayerActivity: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({}) }))
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })
const context = { error: vi.fn() } as unknown as InvocationContext
const request = (method = 'GET', origin = ADMIN_ORIGIN) => ({ method, headers: new Headers({ origin }) }) as HttpRequest

it('aggregates unique approximate active players across 7, 30, and 90 days', async () => {
  const now = 10_000_000_000_000
  vi.mocked(activePlayerActivity).mockResolvedValue([
    { userId: '1', lastActivityAt: now - 2 * 86_400_000 },
    { userId: '3', lastActivityAt: now - 80 * 86_400_000 },
  ])
  expect(await adminActivity({}, now)).toMatchObject({ windows: [{ days: 7, count: 1 }, { days: 30, count: 1 }, { days: 90, count: 2 }] })
})

it('requires the owner and exact admin origin for a read-only GET', async () => {
  vi.mocked(authorizeModerator).mockResolvedValue()
  vi.mocked(activePlayerActivity).mockResolvedValue([])
  expect(await adminAnalyticsHandler(request(), context)).toMatchObject({ status: 200, jsonBody: { windows: [{ days: 7, count: 0 }, { days: 30, count: 0 }, { days: 90, count: 0 }] } })
  expect(await adminAnalyticsHandler(request('POST'), context)).toMatchObject({ status: 405 })
  expect(await adminAnalyticsHandler(request('GET', 'https://other.example'), context)).toMatchObject({ status: 403 })
  expect(authorizeModerator).toHaveBeenCalledTimes(2)
})
