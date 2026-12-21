import { requireFixture } from '../../../../../tests/fixtures/requireFixture.js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { weeklyCup, WEEKLY_CUP_START } from '../../../../../src/domain/race/cupLeaderboard.js'
import { VERIFIED_CUP_SCORING } from '../../../../../src/domain/race/weeklyCupConfiguration.js'
import { decodeAdminCupCalendar } from '../../../../../src/domain/race/adminCupCalendar.js'
import { ADMIN_ORIGIN, authorizeModerator } from '../../../src/admin/adminIdentity.js'
import { historicalCupManifest, cupSnapshotRevision } from '../../../src/cups/historicalCupManifest.js'
import { readCupManifest } from '../../../src/cups/weeklyCupManifestStore.js'
import { publishedSeasons } from '../../../src/admin/seasons/registry.js'
import { winterSeason } from '../../../../../src/domain/progression/seasonDefinition.js'
import { adminCupCalendarHandler, rewardEditActions } from '../../../src/admin/cups/adminCupCalendarRoutes.js'
import { HttpError } from '../../../src/http/http.js'
import { FIRST_PARTITIONED_CUP_WEEK } from '../../../src/cups/cupStorageLocation.js'
import { readCupLifecycle } from '../../../src/cups/cupLifecycleStore.js'
import { newCupLifecycle } from '../../../../../src/domain/race/cupLifecycle.js'
import { planEarlyCupAdvance } from '../../../../../src/domain/race/cupEarlyAdvance.js'

vi.mock('../../../src/admin/seasons/registry.js', () => ({ publishedSeasons: vi.fn() }))
vi.mock('../../../src/cups/cupLifecycleStore.js', () => ({ readCupLifecycle: vi.fn() }))
vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../../src/admin/adminIdentity.js', () => ({ ADMIN_ORIGIN: 'https://admin.example', authorizeModerator: vi.fn() }))
vi.mock('../../../src/infrastructure/config.js', () => ({ getConfig: () => ({ googleClientId: 'test' }) }))
vi.mock('../../../src/cups/weeklyCupManifestStore.js', () => ({ readCupManifest: vi.fn() }))
const week = WEEKLY_CUP_START + 14
const context = { error: vi.fn() } as unknown as InvocationContext
function request(method = 'GET', origin = ADMIN_ORIGIN) {
  return { method, headers: new Headers({ origin }) } as unknown as HttpRequest
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(week * 86400000)
  vi.mocked(readCupManifest).mockResolvedValue(undefined)
  vi.mocked(publishedSeasons).mockResolvedValue([])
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
  expect(calendar?.slots[2]?.admission).toBe('unpublished')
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

it('shows the advanced Cup as current and prevents cancellation or replacement', async () => {
  const previous = historicalCupManifest(week)
  const next = historicalCupManifest(week + 7)
  const cutoff = previous.snapshot.startsAt + 1000
  const plan = requireFixture(planEarlyCupAdvance(previous, next, cutoff))
  vi.setSystemTime(cutoff)
  vi.mocked(readCupLifecycle).mockImplementation(async (_config, id) => id === week ?
    { state: { ...newCupLifecycle(week), committed: { token: 'a'.repeat(32), plan } }, etag: '1' } : undefined)
  vi.mocked(readCupManifest).mockImplementation(async (_config, id) => id === week + 7 ?
    { ...next, admission: 'open', _etag: '1' } : undefined)
  const calendar = decodeAdminCupCalendar((await adminCupCalendarHandler(request(), context)).jsonBody)
  expect(calendar?.currentWeek).toBe(week + 7)
  expect(calendar?.slots[0]).toMatchObject({ admission: 'locked', configuration: { snapshot: next.snapshot, effectiveWindow: { startsAt: cutoff, endsAt: next.snapshot.endsAt } } })
  expect(calendar?.slots[0]?.cancelAvailable).toBeUndefined()
  expect(calendar?.slots[1]?.configuration.snapshot.week).toBe(week + 14)
})


it('shows verified admission without allowing cancellation back to legacy scoring', async () => {
  const snapshot = { ...weeklyCup(week + 7), scoring: VERIFIED_CUP_SCORING }
  vi.mocked(readCupManifest).mockImplementation(async (_config, id) => id === week + 7 ?
    { ...historicalCupManifest(id), snapshot, revision: cupSnapshotRevision(snapshot), admission: 'open', _etag: '1' } : undefined)
  const result = await adminCupCalendarHandler(request(), context)
  expect(result.status).toBe(200)
  const slot = decodeAdminCupCalendar(result.jsonBody)?.slots[1]
  expect(slot?.verification).toEqual({ pending: 0, closure: 'open' })
  expect(slot?.cancelAvailable).toBeUndefined()
})

it('shows the projected adjusted new-epoch calendar without resolving an unpublished competition', async () => {
  const activeWeek = FIRST_PARTITIONED_CUP_WEEK - 7
  const anchor = { week: activeWeek, revision: cupSnapshotRevision(weeklyCup(activeWeek)),
    startsAt: Date.parse('2026-12-14T04:59:42.366Z'), endsAt: Date.parse('2026-12-21T00:00:00Z') }
  vi.setSystemTime(new Date('2026-12-17T16:00:00Z'))
  vi.mocked(readCupLifecycle).mockImplementation(async (_config, id) => id === WEEKLY_CUP_START ?
    { etag: 'calendar', state: { ...newCupLifecycle(id), calendarAdjustments: [anchor] } } : undefined)
  const result = await adminCupCalendarHandler(request(), context)
  expect(result.status).toBe(200)
  const calendar = requireFixture(decodeAdminCupCalendar(result.jsonBody))
  expect(calendar.currentWeek).toBe(activeWeek)
  expect(calendar.slots[1]).toMatchObject({ admission: 'unpublished', configuration: {
    source: 'bundled', snapshot: { week: FIRST_PARTITIONED_CUP_WEEK },
    effectiveWindow: { startsAt: anchor.endsAt, endsAt: Date.parse('2026-12-28T00:00:00Z') }, calendarAdjusted: true } })
  expect(calendar.endEditAvailable).toBeUndefined()
  expect(vi.mocked(readCupLifecycle).mock.calls.every(([, id]) => id < FIRST_PARTITIONED_CUP_WEEK)).toBe(true)
  expect(calendar.slots.slice(1).every(slot => slot.admission === 'unpublished' && !slot.cancelAvailable)).toBe(true)
})


it('enables both prize editors for future unused Cups, including cars with only catalog skins', () => {
  expect(rewardEditActions(false)).toEqual({})
  expect(rewardEditActions(true)).toEqual({ racerEditAvailable: true, rewardEditAvailable: true })
})

it('labels scheduled Cups from published seasons by nominal ID', async () => {
  const season = { ...winterSeason, id: '12345678-1234-4234-8234-123456789abc', title: 'Spring', weeks: [week + 7, week + 14] }
  vi.mocked(publishedSeasons).mockResolvedValue([season])
  const calendar = decodeAdminCupCalendar((await adminCupCalendarHandler(request(), context)).jsonBody)
  expect(calendar?.slots[0]?.season).toBeUndefined()
  expect(calendar?.slots[1]?.season).toEqual({ title: 'Spring', week: 1, total: 2 })
  expect(calendar?.slots[2]?.season).toEqual({ title: 'Spring', week: 2, total: 2 })
  expect(calendar?.slots[3]?.season).toBeUndefined()
})

it('fails visibly when the published season registry cannot be read', async () => {
  vi.mocked(publishedSeasons).mockRejectedValueOnce(new Error('Registry unavailable'))
  expect((await adminCupCalendarHandler(request(), context)).status).toBe(503)
})
