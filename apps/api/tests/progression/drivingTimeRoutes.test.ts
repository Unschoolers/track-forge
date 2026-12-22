import type { HttpRequest, InvocationContext } from '@azure/functions'
import { afterEach, expect, it, vi } from 'vitest'
import { gamePrincipal } from '../../src/auth/auth.js'
import { drivingTimeHandler } from '../../src/progression/drivingTimeRoutes.js'
import { recordDrivingTime } from '../../src/progression/drivingTimeStore.js'

vi.mock('../../src/auth/auth.js', () => ({ gamePrincipal: vi.fn() }))
vi.mock('../../src/progression/drivingTimeStore.js', () => ({ recordDrivingTime: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({ googleClientId: 'client' }) }))
vi.mock('../../src/infrastructure/monitoredFunctions.js', () => ({ registerHttp: vi.fn() }))
vi.mock('../../src/infrastructure/backendException.js', () => ({ logBackendException: vi.fn() }))

const now = Date.UTC(2026, 11, 22)
const context = {} as InvocationContext
function request(body: unknown, origin = 'https://game.example', method = 'POST') {
  return { method, headers: new Headers({ origin }), text: async () => JSON.stringify(body) } as HttpRequest
}
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.clearAllMocks() })

it('authenticates guests and registered players before writing only their own time', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_ALLOWED_ORIGINS', 'https://game.example')
  vi.spyOn(Date, 'now').mockReturnValue(now)
  const minutes = [{ minute: now / 60_000, ms: 123 }]
  for (const kind of ['guest', 'registered'] as const) {
    vi.mocked(gamePrincipal).mockResolvedValue({ userId: kind, kind })
    const result = await drivingTimeHandler(request({ minutes }), context)
    expect(result).toMatchObject({ status: 204, headers: { 'Access-Control-Allow-Origin': 'https://game.example' } })
    expect(recordDrivingTime).toHaveBeenLastCalledWith({ googleClientId: 'client' }, kind, minutes, now)
  }
})

it('rejects disabled, untrusted-origin, invalid and unauthenticated requests without writes', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'false')
  vi.stubEnv('TRACKFORGE_ALLOWED_ORIGINS', 'https://game.example')
  expect(await drivingTimeHandler(request({}), context)).toMatchObject({ status: 404 })
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  expect(await drivingTimeHandler(request({}, 'https://evil.example'), context)).toMatchObject({ status: 403 })
  vi.mocked(gamePrincipal).mockResolvedValue({ userId: '123', kind: 'registered' })
  expect(await drivingTimeHandler(request({ minutes: [] }), context)).toMatchObject({ status: 400 })
  vi.mocked(gamePrincipal).mockRejectedValueOnce(new Error('authentication unavailable'))
  expect(await drivingTimeHandler(request({}), context)).toMatchObject({ status: 500 })
  expect(recordDrivingTime).not.toHaveBeenCalled()
})

it('handles preflight without authentication', async () => {
  vi.stubEnv('TRACKFORGE_ALLOWED_ORIGINS', 'https://game.example')
  expect(await drivingTimeHandler(request({}, 'https://game.example', 'OPTIONS'), context)).toMatchObject({ status: 204 })
  expect(gamePrincipal).not.toHaveBeenCalled()
})
