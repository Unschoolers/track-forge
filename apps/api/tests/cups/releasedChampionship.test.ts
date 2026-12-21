import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { newSeason, winterSeason } from '../../../../src/domain/progression/seasonDefinition.js'
import { publishedSeasons } from '../../src/admin/seasons/registry.js'
import { readSeasonChampionship } from '../../src/cups/seasonChampionship.js'
import { seasonChampionshipHandler } from '../../src/cups/seasonChampionshipRoutes.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/auth/auth.js', () => ({ gameUser: async () => '222' }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({}) }))
vi.mock('../../src/admin/seasons/registry.js', () => ({ publishedSeasons: vi.fn() }))
vi.mock('../../src/cups/seasonChampionship.js', () => ({ readSeasonChampionship: vi.fn() }))

const season = { ...newSeason('76b298c4-39f0-4137-95ad-341d5ab671f4'), title: 'Spring Cup', weeks: [20850, 20857, 20864],
  startsAt: Date.UTC(2027, 0, 25), endsAt: Date.UTC(2027, 1, 15) }
const context = { error: vi.fn() } as unknown as InvocationContext
function request(seasonId?: string) {
  const query = new URLSearchParams(seasonId === undefined ? {} : { seasonId })
  return { method: 'GET', query, headers: new Headers() } as HttpRequest
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(publishedSeasons).mockResolvedValue([season])
  vi.mocked(readSeasonChampionship).mockImplementation(async (_config, _viewer, _now, selected) => ({
    seasonId: selected?.id ?? winterSeason.id, cups: [], entries: [], mine: null, final: false,
  }))
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.resetAllMocks() })

it('preserves the Winter default while selecting a started season by ID through its archive', async () => {
  vi.setSystemTime(season.startsAt)
  expect((await seasonChampionshipHandler(request(), context)).jsonBody).toMatchObject({ seasonId: winterSeason.id })
  expect(publishedSeasons).not.toHaveBeenCalled()
  expect((await seasonChampionshipHandler(request(season.id), context)).jsonBody).toMatchObject({ seasonId: season.id })
  expect(readSeasonChampionship).toHaveBeenLastCalledWith({}, '222', season.startsAt, season)
  vi.setSystemTime(season.endsAt)
  expect((await seasonChampionshipHandler(request(season.id), context)).jsonBody).toMatchObject({ seasonId: season.id })
})

it('returns the same missing response for upcoming and unpublished identities', async () => {
  vi.setSystemTime(season.startsAt - 1)
  const future = await seasonChampionshipHandler(request(season.id), context)
  const missing = await seasonChampionshipHandler(request('2c4268c4-39f0-4137-95ad-341d5ab674de'), context)
  expect(future).toEqual(missing)
  expect(future.status).toBe(404)
  expect((await seasonChampionshipHandler(request('malformed'), context)).status).toBe(400)
  expect(readSeasonChampionship).not.toHaveBeenCalled()
})
