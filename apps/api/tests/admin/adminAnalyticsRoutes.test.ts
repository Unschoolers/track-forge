import { afterEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { adminActivity, adminAnalyticsHandler } from '../../src/admin/adminAnalyticsRoutes.js'
import { ADMIN_ORIGIN } from '../../src/admin/adminIdentity.js'
import { authorizeModerator } from '../../src/admin/adminIdentity.js'
import { activePlayerActivity } from '../../src/auth/playerPresence.js'
import { readPlayerAccountTypes } from '../../src/admin/playerAccountMix.js'
vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/admin/adminIdentity.js', async importOriginal => ({ ...(await importOriginal<typeof import('../../src/admin/adminIdentity.js')>()), authorizeModerator: vi.fn() }))
vi.mock('../../src/auth/playerPresence.js', () => ({ activePlayerActivity: vi.fn() }))
vi.mock('../../src/admin/playerAccountMix.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../../src/admin/playerAccountMix.js')>()), readPlayerAccountTypes: vi.fn(),
}))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({}) }))
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })
const context = { error: vi.fn(), warn: vi.fn() } as unknown as InvocationContext
const request = (method = 'GET', origin = ADMIN_ORIGIN) => ({ method, headers: new Headers({ origin }) }) as HttpRequest

it('adds current account types only for opted-in activity windows', async () => {
  const now = 1_800_000_000_000
  const day = 86_400_000
  const guest = `guest_${'a'.repeat(32)}`
  const linked = `guest_${'b'.repeat(32)}`
  vi.mocked(activePlayerActivity).mockResolvedValue([
    { userId: '123', lastActivityAt: now, firstSyncedAt: now },
    { userId: guest, lastActivityAt: now - 7 * day, firstSyncedAt: now - 8 * day,
      raceMilestones: { firstDay: true, nextDay: false, daySeven: false } },
    { userId: linked, lastActivityAt: now - 30 * day },
    { userId: '456', lastActivityAt: now - 90 * day - 1 },
  ])
  vi.mocked(readPlayerAccountTypes).mockResolvedValue(new Map([[guest, 'guest'], [linked, 'email']]))
  const normal = await adminActivity({}, now)
  expect(readPlayerAccountTypes).not.toHaveBeenCalled()
  expect(normal).not.toHaveProperty('launch')
  expect(normal.lastDay).not.toHaveProperty('providers')
  expect(normal.windows[0]).not.toHaveProperty('providers')
  const enriched = await adminActivity({}, now, { onUnavailable: vi.fn() })
  expect(readPlayerAccountTypes).toHaveBeenCalledExactlyOnceWith({}, ['123', guest, linked])
  expect(enriched.lastDay.providers).toEqual({ email: 0, google: 1, guest: 0, unknown: 0 })
  expect(enriched.windows.map(row => row.providers)).toEqual([
    { email: 0, google: 1, guest: 1, unknown: 0 },
    { email: 1, google: 1, guest: 1, unknown: 0 },
    { email: 1, google: 1, guest: 1, unknown: 0 },
  ])
  expect(JSON.stringify(enriched)).not.toMatch(/userId|guest_|linkSubject/)
})

it('withholds all provider counts if the identity read fails while retaining activity', async () => {
  vi.mocked(activePlayerActivity).mockResolvedValue([{ userId: '123', lastActivityAt: 100, firstSyncedAt: 100 }])
  vi.mocked(readPlayerAccountTypes).mockRejectedValue(new Error('sensitive storage failure'))
  const onUnavailable = vi.fn()
  const result = await adminActivity({}, 100, { onUnavailable })
  expect(result.lastDay).toEqual({ count: 1, newPlayers: 1, providers: null })
  expect(result.windows.every(row => row.providers === null && row.count === 1)).toBe(true)
  expect(onUnavailable).toHaveBeenCalledExactlyOnceWith()
  expect(JSON.stringify(result)).not.toContain('sensitive')
})

it('opts in through the owner route only for accounts=1', async () => {
  vi.mocked(authorizeModerator).mockResolvedValue()
  vi.mocked(activePlayerActivity).mockResolvedValue([])
  vi.mocked(readPlayerAccountTypes).mockResolvedValue(new Map())
  const withQuery = (query: string) => ({ ...request(), query: new URLSearchParams(query) }) as HttpRequest
  const result = await adminAnalyticsHandler(withQuery('accounts=1'), context)
  expect(result.jsonBody).toMatchObject({ lastDay: { count: 0, providers: { email: 0, google: 0, guest: 0, unknown: 0 } } })
  await adminAnalyticsHandler(withQuery('accounts=0'), context)
  expect(readPlayerAccountTypes).toHaveBeenCalledOnce()
})

it('aggregates unique approximate active players across 7, 30, and 90 days', async () => {
  const now = 10_000_000_000_000
  vi.mocked(activePlayerActivity).mockResolvedValue([
    { userId: '1', lastActivityAt: now - 2 * 86_400_000 },
    { userId: '3', lastActivityAt: now - 80 * 86_400_000 },
  ])
  expect(await adminActivity({}, now)).toMatchObject({ windows: [{ days: 7, count: 1 }, { days: 30, count: 1 }, { days: 90, count: 2 }] })
})

it('counts first cloud syncs within each inclusive window, without exposing player IDs', async () => {
  const day = 86_400_000
  const now = 1_800_000_000_000
  vi.mocked(activePlayerActivity).mockResolvedValue([
    { userId: `guest_${'a'.repeat(32)}`, firstSyncedAt: now - day, lastActivityAt: now },
    { userId: '222', firstSyncedAt: now - 7 * day, lastActivityAt: now - 7 * day },
    { userId: '333', firstSyncedAt: now - 30 * day, lastActivityAt: now - day },
    { userId: '444', firstSyncedAt: now - 90 * day, lastActivityAt: now - 30 * day },
    { userId: '555', firstSyncedAt: now - 90 * day - 1, lastActivityAt: now },
    { userId: '666', lastActivityAt: now },
  ])
  const report = await adminActivity({}, now)
  expect(report.lastDay).toEqual({ count: 4, newPlayers: 1 })
  expect(report.windows).toEqual([
    { days: 7, count: 5, newPlayers: 2 }, { days: 30, count: 6, newPlayers: 3 }, { days: 90, count: 6, newPlayers: 4 },
  ])
  expect(JSON.stringify(report)).not.toMatch(/userId|guest_|firstSyncedAt/)
  expect(activePlayerActivity).toHaveBeenCalledOnce()
})

it('requires the owner and exact admin origin for a read-only GET', async () => {
  vi.mocked(authorizeModerator).mockResolvedValue()
  vi.mocked(activePlayerActivity).mockResolvedValue([])
  expect(await adminAnalyticsHandler(request(), context)).toMatchObject({ status: 200, jsonBody: { windows: [{ days: 7, count: 0 }, { days: 30, count: 0 }, { days: 90, count: 0 }] } })
  expect(await adminAnalyticsHandler(request('POST'), context)).toMatchObject({ status: 405 })
  expect(await adminAnalyticsHandler(request('GET', 'https://other.example'), context)).toMatchObject({ status: 403 })
  expect(authorizeModerator).toHaveBeenCalledTimes(2)
})
