import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { weeklyCup, WEEKLY_CUP_START } from '../../../src/domain/race/cupLeaderboard.js'
import { decodeAdminCupCalendar } from '../../../src/domain/race/adminCupCalendar.js'
import { ADMIN_ORIGIN, authorizeModerator } from './adminIdentity.js'
import { historicalCupManifest, cupSnapshotRevision } from './historicalCupManifest.js'
import { readCupManifest } from './weeklyCupManifestStore.js'
import { adminCupCalendarHandler } from './adminCupCalendarRoutes.js'
import { HttpError } from './http.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('./adminIdentity.js', () => ({ ADMIN_ORIGIN: 'https://admin.example', authorizeModerator: vi.fn() }))
vi.mock('./config.js', () => ({ getConfig: () => ({ googleClientId: 'test' }) }))
vi.mock('./weeklyCupManifestStore.js', () => ({ readCupManifest: vi.fn() }))
const week = WEEKLY_CUP_START + 14
const context = { error: vi.fn() } as unknown as InvocationContext
function request(method = 'GET', origin = ADMIN_ORIGIN) {
  return { method, headers: new Headers({ origin }) } as unknown as HttpRequest
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(week * 86400000)
  vi.mocked(readCupManifest).mockResolvedValue(undefined)
})
afterEach(() => { vi.useRealTimers(); vi.resetAllMocks() })

it('shows eight ordered weeks including actual stored admission states instead of only bundled forecasts', async () => {
  const snapshot = { ...weeklyCup(week + 7), title: 'Remote Cup' }
  vi.mocked(readCupManifest).mockImplementation(async (_config, id) => id === week + 7 ?
    { ...historicalCupManifest(id), snapshot, revision: cupSnapshotRevision(snapshot), admission: 'open', _etag: '1' } : undefined)
  const result = await adminCupCalendarHandler(request(), context)
  expect(result.status).toBe(200)
  const calendar = decodeAdminCupCalendar(result.jsonBody)
  expect(calendar?.slots).toHaveLength(8)
  expect(calendar?.slots[0]).toMatchObject({ admission: 'legacy', configuration: { snapshot: weeklyCup(week) } })
  expect(calendar?.slots[1]).toMatchObject({ admission: 'open', configuration: { source: 'published', snapshot } })
  expect(calendar?.slots[2]?.admission).toBe('automatic')
  expect(readCupManifest).toHaveBeenCalledTimes(8)
})
it('requires owner authorization and never exposes a write operation', async () => {
  expect((await adminCupCalendarHandler(request('GET', 'https://other.example'), context)).status).toBe(403)
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'Owner only.'))
  expect((await adminCupCalendarHandler(request(), context)).status).toBe(403)
  expect((await adminCupCalendarHandler(request('POST'), context)).status).toBe(405)
  expect(readCupManifest).not.toHaveBeenCalled()
})
it('fails rather than showing an automatic forecast when Cosmos is unavailable', async () => {
  vi.mocked(readCupManifest).mockRejectedValueOnce(new Error('Database unavailable'))
  expect((await adminCupCalendarHandler(request(), context)).status).toBe(503)
})
