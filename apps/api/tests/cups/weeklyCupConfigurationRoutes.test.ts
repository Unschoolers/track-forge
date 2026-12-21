import { requireFixture } from '../../../../tests/fixtures/requireFixture.js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { weeklyCup, WEEKLY_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import { decodeWeeklyCupConfiguration } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { gameUser } from '../../src/auth/auth.js'
import { HttpError } from '../../src/http/http.js'
import { readCupManifest } from '../../src/cups/weeklyCupManifestStore.js'
import { historicalCupManifest } from '../../src/cups/historicalCupManifest.js'
import { readCupLifecycle } from '../../src/cups/cupLifecycleStore.js'
import { newCupLifecycle } from '../../../../src/domain/race/cupLifecycle.js'
import { planEarlyCupAdvance } from '../../../../src/domain/race/cupEarlyAdvance.js'
import { weeklyCupConfigurationHandler } from '../../src/cups/weeklyCupConfigurationRoutes.js'

vi.mock('../../src/cups/cupLifecycleStore.js', () => ({ readCupLifecycle: vi.fn() }))
vi.mock('../../src/cups/weeklyCupManifestStore.js', () => ({ readCupManifest: vi.fn(async () => undefined), lockCupForResult: vi.fn() }))
vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/auth/auth.js', () => ({ gameUser: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({ googleClientId: 'test' }) }))
const context = { error: vi.fn() } as unknown as InvocationContext
const request = (week?: string, method = 'GET', origin?: string) => ({
  method, headers: new Headers(origin ? { origin } : {}),
  query: new URLSearchParams(week === undefined ? {} : { week }),
}) as unknown as HttpRequest

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-14T00:00:00Z'))
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_ALLOWED_ORIGINS', 'https://game.example')
  vi.mocked(gameUser).mockResolvedValue('111')
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.resetAllMocks() })

it('serves the exact current configuration at the UTC rollover, with a stable revision', async () => {
  const result = await weeklyCupConfigurationHandler(request(), context)
  expect(result.status).toBe(200)
  const config = decodeWeeklyCupConfiguration(result.jsonBody)
  expect(config).toEqual({ schemaVersion: 1, source: 'bundled',
    revision: historicalCupManifest(WEEKLY_CUP_START + 14).revision, snapshot: weeklyCup(WEEKLY_CUP_START + 14) })
  vi.setSystemTime(new Date('2026-12-13T23:59:59.999Z'))
  const previous = await weeklyCupConfigurationHandler(request(), context)
  expect(decodeWeeklyCupConfiguration(previous.jsonBody)?.snapshot).toEqual(weeklyCup(WEEKLY_CUP_START + 7))
})

it('returns a historical revision without revealing future Cup configurations', async () => {
  const historic = await weeklyCupConfigurationHandler(request(String(WEEKLY_CUP_START + 7)), context)
  expect(historic.status).toBe(200)
  expect(decodeWeeklyCupConfiguration(historic.jsonBody)?.snapshot.extraReward).toEqual({ skinId: 'yellow:vintage', topRank: 3 })
  for (const invalid of [String(WEEKLY_CUP_START + 21), String(WEEKLY_CUP_START + 1), 'bad', `0${WEEKLY_CUP_START}`])
    expect((await weeklyCupConfigurationHandler(request(invalid), context)).status).toBe(400)
})

it('requires game authentication, valid origin and read-only methods', async () => {
  expect((await weeklyCupConfigurationHandler(request(undefined, 'OPTIONS', 'https://game.example'), context)).status).toBe(204)
  expect((await weeklyCupConfigurationHandler(request(undefined, 'POST'), context)).status).toBe(405)
  expect((await weeklyCupConfigurationHandler(request(undefined, 'GET', 'https://other.example'), context)).status).toBe(403)
  expect(gameUser).not.toHaveBeenCalled()
  vi.mocked(gameUser).mockRejectedValueOnce(new HttpError(401, 'Sign in.'))
  expect((await weeklyCupConfigurationHandler(request(), context)).status).toBe(401)
  vi.mocked(gameUser).mockRejectedValueOnce(new HttpError(426, 'Update.'))
  expect((await weeklyCupConfigurationHandler(request(), context)).status).toBe(426)
})

it('returns the advanced Cup on the current route without changing either original revision', async () => {
  const week = WEEKLY_CUP_START + 7
  const current = historicalCupManifest(week), next = historicalCupManifest(week + 7)
  const cutoff = current.snapshot.startsAt + 1000
  const plan = requireFixture(planEarlyCupAdvance(current, next, cutoff))
  vi.setSystemTime(cutoff)
  vi.mocked(readCupLifecycle).mockImplementation(async (_config, id) => id === week ?
    { state: { ...newCupLifecycle(week), committed: { token: 'a'.repeat(32), plan } }, etag: '1' } : undefined)
  const result = await weeklyCupConfigurationHandler(request(), context)
  expect(result.status).toBe(200)
  expect(decodeWeeklyCupConfiguration(result.jsonBody)).toMatchObject({ revision: next.revision, snapshot: next.snapshot,
    effectiveWindow: { startsAt: cutoff, endsAt: next.snapshot.endsAt } })
  expect(decodeWeeklyCupConfiguration((await weeklyCupConfigurationHandler(request(String(week)), context)).jsonBody))
    .toMatchObject({ revision: current.revision, effectiveWindow: { startsAt: current.snapshot.startsAt, endsAt: cutoff } })
  expect((await weeklyCupConfigurationHandler(request(String(week + 14)), context)).status).toBe(400)
})

it('includes the selected published racer as presentation without changing the race revision', async () => {
  const manifest = historicalCupManifest(WEEKLY_CUP_START + 14)
  const racerReward = { id: 'precision-driver', label: 'Precision Driver', revision: 'b'.repeat(64),
    avatar: { car: 'red' as const, rarity: 'Common' as const } }
  vi.mocked(readCupManifest).mockResolvedValueOnce({ ...manifest, racerReward, _etag: '1' })
  const result = await weeklyCupConfigurationHandler(request(), context)
  const selection = decodeWeeklyCupConfiguration(result.jsonBody)
  expect(selection).toMatchObject({ source: 'published', revision: manifest.revision, snapshot: manifest.snapshot, racerReward })
})
