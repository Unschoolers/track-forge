import { afterEach, expect, it, vi } from 'vitest'
import { app, type HttpRequest } from '@azure/functions'
import { economyDailyHandler } from '../../src/progression/economyDailyRoutes.js'
import { readEconomyDay } from '../../src/progression/economyFeed.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn(), timer: vi.fn() } }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({}) }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: () => 'analytics' }))
vi.mock('../../src/progression/economyFeed.js', () => ({ readEconomyDay: vi.fn(), projectEconomy: vi.fn() }))
const registration = vi.mocked(app.http).mock.calls[0]
const timers = vi.mocked(app.timer).mock.calls.map(([name, options]) => [name, options.schedule])
const request = (date: string) => ({ query: new URLSearchParams({ date }) }) as HttpRequest
afterEach(() => vi.unstubAllEnvs())

it('requires a function key and rejects invalid dates before any read', async () => {
  expect(registration[1]).toMatchObject({ authLevel: 'function', methods: ['GET'] })
  vi.stubEnv('TRACKFORGE_ENABLED', 'false')
  expect((await economyDailyHandler(request('2024-01-01'))).status).toBe(404)
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  for (const date of ['checkpoint', '2025-02-29', '9999-01-01', '']) {
    expect((await economyDailyHandler(request(date))).status).toBe(400)
  }
  expect(readEconomyDay).not.toHaveBeenCalled()
  expect((await economyDailyHandler(request('2024-02-29'))).status).toBe(200)
  expect(readEconomyDay).toHaveBeenCalledWith('analytics', '2024-02-29')
})

it('staggers hourly analytics without changing the season projection', () => {
  expect(timers).toEqual([
    ['trackForgeProjectEconomyDaily', '0 5 * * * *'],
    ['trackForgeProjectShopStock', '0 20 * * * *'],
    ['trackForgeProjectActivityDaily', '0 10 * * * *'],
    ['trackForgeProjectSeason', '0 23 * * * *'],
    ['trackForgeProjectCupAnalytics', '0 50 * * * *'],
  ])
})
