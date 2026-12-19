import type { HttpRequest, InvocationContext } from '@azure/functions'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { guestAcquireHandler } from '../../src/auth/guestSessionRoutes.js'
import { admitGuestRequest } from '../../src/auth/guestAdmission.js'
import { guestRecoveryStore, recoverGuest } from '../../src/auth/guestRecovery.js'
import { getConfig } from '../../src/infrastructure/config.js'
import { HttpError } from '../../src/http/http.js'

vi.mock('../../src/auth/guestAdmission.js', () => ({ admitGuestRequest: vi.fn(), guestAdmissionStore: vi.fn() }))
vi.mock('../../src/auth/guestRecovery.js', () => ({ recoverGuest: vi.fn(), guestRecoveryStore: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: vi.fn() }))
const registrations = vi.hoisted(() => [] as unknown[][])
vi.mock('../../src/infrastructure/monitoredFunctions.js', () => ({ registerHttp: (...args: unknown[]) => { registrations.push(args) } }))
const context = { error: vi.fn() } as unknown as InvocationContext
const body = { secret: 'synthetic-credential', expectedUserId: `guest_${'b'.repeat(32)}` }
const request = (value: unknown, method = 'POST') => ({ method, headers: new Headers(), text: async () => JSON.stringify(value) }) as HttpRequest

it('registers the public guest acquisition endpoint', () => {
  expect(registrations).toContainEqual(['trackForgeGuestSession', {
    methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/session/guest', handler: guestAcquireHandler,
  }])
})
beforeEach(() => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_SESSIONS_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.test/', databaseId: 'test', googleClientId: 'test' })
})
afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs() })

it('requires durable admission before recovery and returns the authoritative kind', async () => {
  vi.mocked(recoverGuest).mockResolvedValue({ userId: body.expectedUserId, accountKind: 'guest', accessToken: 'a', refreshToken: 'r', accessExpiresAt: 1, expiresAt: 2 })
  const result = await guestAcquireHandler(request(body), context)
  expect(result.status).toBe(200)
  expect(result.jsonBody).toMatchObject({ userId: body.expectedUserId, accountKind: 'guest' })
  expect(admitGuestRequest).toHaveBeenCalledBefore(recoverGuest)
})

it('does not create or recover a guest when admission is exhausted', async () => {
  vi.mocked(admitGuestRequest).mockRejectedValueOnce(new HttpError(429, 'Guest sign-in is busy.'))
  expect((await guestAcquireHandler(request(body), context)).status).toBe(429)
  expect(recoverGuest).not.toHaveBeenCalled()
})

it('rejects malformed request bodies before application admission', async () => {
  expect((await guestAcquireHandler(request({ ...body, admin: true }), context)).status).toBe(400)
  expect(admitGuestRequest).not.toHaveBeenCalled()
  expect(guestRecoveryStore).not.toHaveBeenCalled()
})

it('does not disclose the recovery credential in telemetry or a failure response', async () => {
  vi.mocked(recoverGuest).mockRejectedValueOnce(new Error(`SDK error: ${body.secret}`))
  const result = await guestAcquireHandler(request(body), context)
  expect(result.status).toBe(503)
  expect(JSON.stringify(result.jsonBody)).not.toContain(body.secret)
  expect(JSON.stringify(vi.mocked(context.error).mock.calls)).not.toContain(body.secret)
})
