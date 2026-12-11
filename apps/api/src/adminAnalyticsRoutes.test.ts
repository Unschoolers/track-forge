import { afterEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { adminActivity, adminAnalyticsHandler } from './adminAnalyticsRoutes.js'
import { ADMIN_ORIGIN } from './adminIdentity.js'
import { cosmosContainer } from './cloudCosmos.js'
import { authorizeModerator } from './adminIdentity.js'
vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('./cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('./adminIdentity.js', async importOriginal => ({ ...(await importOriginal<typeof import('./adminIdentity.js')>()), authorizeModerator: vi.fn() }))
vi.mock('./cosmosErrors.js', () => ({ withCosmosRetry: (run: () => Promise<unknown>) => run() }))
vi.mock('./config.js', () => ({ getConfig: () => ({}) }))
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })
const context = { error: vi.fn() } as unknown as InvocationContext
const request = (method = 'GET', origin = ADMIN_ORIGIN) => ({ method, headers: new Headers({ origin }) }) as HttpRequest

it('aggregates unique approximate active players across 7, 30, and 90 days', async () => {
  const now = 10_000_000_000_000
  const query = vi.fn((spec: { query: string }) => ({ fetchAll: async () => ({ resources: spec.query.includes('inbox-presence')
    ? [{ userId: '1', lastConnectedAt: now - 2 * 86_400_000 }, { userId: '2', lastConnectedAt: now - 20 * 86_400_000 }]
    : spec.query.includes('account-deletion-job') ? [{ userId: '2' }]
    : spec.query.includes('id = "progress"') ? [{ userId: '1', _ts: Math.floor((now - 10 * 86_400_000) / 1000) }, { userId: '3', _ts: Math.floor((now - 80 * 86_400_000) / 1000) }]
    : [] }) }))
  vi.mocked(cosmosContainer).mockReturnValue({ items: { query } } as unknown as ReturnType<typeof cosmosContainer>)
  expect(await adminActivity({}, now)).toMatchObject({ windows: [{ days: 7, count: 1 }, { days: 30, count: 1 }, { days: 90, count: 2 }] })
})

it('includes enabled device-session timestamps in the activity estimate', async () => {
  vi.stubEnv('TRACKFORGE_SESSIONS_ENABLED', 'true')
  const now = 10_000_000_000_000
  const query = vi.fn((spec: { query: string }) => ({ fetchAll: async () => ({ resources: spec.query.includes('device-session')
    ? [{ userId: '9', _ts: Math.floor((now - 3 * 86_400_000) / 1000) }] : [] }) }))
  vi.mocked(cosmosContainer).mockReturnValue({ items: { query } } as unknown as ReturnType<typeof cosmosContainer>)
  expect(await adminActivity({}, now)).toMatchObject({ windows: [{ days: 7, count: 1 }, { days: 30, count: 1 }, { days: 90, count: 1 }] })
  expect(cosmosContainer).toHaveBeenCalledWith({}, 'sessions')
})

it('requires the owner and exact admin origin for a read-only GET', async () => {
  vi.mocked(authorizeModerator).mockResolvedValue()
  vi.mocked(cosmosContainer).mockReturnValue({ items: { query: () => ({ fetchAll: async () => ({ resources: [] }) }) } } as unknown as ReturnType<typeof cosmosContainer>)
  expect(await adminAnalyticsHandler(request(), context)).toMatchObject({ status: 200, jsonBody: { windows: [{ days: 7, count: 0 }, { days: 30, count: 0 }, { days: 90, count: 0 }] } })
  expect(await adminAnalyticsHandler(request('POST'), context)).toMatchObject({ status: 405 })
  expect(await adminAnalyticsHandler(request('GET', 'https://other.example'), context)).toMatchObject({ status: 403 })
  expect(authorizeModerator).toHaveBeenCalledTimes(2)
})
