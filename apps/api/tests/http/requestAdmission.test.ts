import { app, type HttpHandler } from '@azure/functions'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { gameUser } from '../../src/auth/auth.js'
import { HttpError, response } from '../../src/http/http.js'
import { RequestBudget } from '../../src/http/requestBudget.js'
import { policies, trafficFor } from '../../src/http/requestPolicy.js'
import { registerHttp } from '../../src/infrastructure/monitoredFunctions.js'
import { testContext, testRequest } from '../httpScenario.js'

const auth = vi.hoisted(() => ({ user: vi.fn(), admission: vi.fn() }))
vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/auth/deviceSessions.js', () => ({ sessionPrincipal: auth.user, sessionStore: () => ({}) }))
vi.mock('../../src/auth/guestLink.js', () => ({ admitLegacyGoogleSession: auth.admission, reserveLegacyGoogleOwner: auth.user }))
vi.mock('../../src/auth/googleIdentity.js', () => ({ verifyGoogleIdentity: () => ({ provider: 'google', subject: '101' }), verifyGoogleUser: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({}) }))
vi.mock('../../src/account/accountDeletionStore.js', () => ({ requireAccountNotDeleting: vi.fn() }))

const context = testContext()
const origin = 'https://game.example'
const client = '192.0.2.3'
const publish = 'tracks/public'
let now = 0
beforeEach(() => {
  vi.stubEnv('TRACKFORGE_SESSIONS_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_ALLOWED_ORIGINS', origin)
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  auth.user.mockResolvedValue({ userId: '101', kind: 'registered' })
})
afterEach(() => {
  now += 120_000
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

function endpoint(path: string, handler: HttpHandler, authLevel: 'anonymous' | 'function' = 'anonymous') {
  registerHttp('example', { route: `trackforge/${path}`, authLevel, handler })
  const registered = vi.mocked(app.http).mock.calls.at(-1)?.[1].handler
  if (!registered) throw new Error('Missing registration')
  return (method = 'POST', headers: Record<string, string> = {}) =>
    registered(testRequest(method, { headers: { origin, 'client-ip': client, authorization: 'Bearer tf1a.valid', ...headers } }), context)
}

function authenticated(run: (user: string) => void): HttpHandler {
  return async request => {
    try {
      const user = await gameUser(request, 'client')
      run(user)
      return response(200)
    } catch (error) {
      if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
      throw error
    }
  }
}

it('rejects at the shared network boundary before any provider work and isolates refresh, preflight and other networks', async () => {
  const hit = vi.fn(() => response(204))
  const login = endpoint('auth/email/start', hit)
  const guest = endpoint('session/guest', hit)
  const refresh = endpoint('auth/refresh', hit)
  const limit = policies.signIn.network.burst
  for (let i = 0; i < limit; i++) {
    expect((await login('POST', { 'client-ip': `${client}:${1000 + i}`, 'x-forwarded-for': `192.0.2.${i}` })).status).toBe(204)
  }
  expect(await guest('POST', { 'client-ip': `::ffff:${client}` })).toMatchObject({
    status: 429, headers: { 'Retry-After': '1', 'Access-Control-Expose-Headers': 'Retry-After', 'Access-Control-Allow-Origin': origin, 'Cache-Control': 'no-store' },
  })
  expect(await login('POST', { origin: 'https://untrusted.example' })).toMatchObject({ status: 403 })
  expect(hit).toHaveBeenCalledTimes(limit)
  expect((await guest('OPTIONS')).status).toBe(204)
  expect((await refresh()).status).toBe(204)
  expect((await guest('POST', { 'client-ip': '192.0.2.4' })).status).toBe(204)
  now += 500
  expect((await login()).status).toBe(204)
})

it('uses the same trusted account across sessions, IPs and Google login while protecting neighbours and reads', async () => {
  const write = vi.fn()
  const tracks = endpoint(publish, authenticated(write))
  for (let i = 0; i < 5; i++) expect((await tracks('POST', { authorization: `Bearer tf1a.token${i}` })).status).toBe(200)
  expect(await tracks('POST', { 'client-ip': '198.51.100.1' })).toMatchObject({ status: 429, headers: { 'Retry-After': '12' } })
  expect(auth.admission).toHaveBeenCalledTimes(5)
  auth.user.mockResolvedValueOnce('101')
  now += 1000
  expect(await tracks('POST', { authorization: 'Bearer google' })).toMatchObject({ status: 429, headers: { 'Retry-After': '11' } })
  expect(write).toHaveBeenCalledTimes(5)
  auth.user.mockResolvedValueOnce({ userId: '202', kind: 'registered' })
  expect((await tracks()).status).toBe(200)
  expect((await tracks('GET')).status).toBe(200)
  now += 11_000
  expect((await tracks()).status).toBe(200)
  expect(write.mock.calls.flat().slice(-3)).toEqual(['202', '101', '101'])
})

it('admits a burst of personal library transfers alongside gameplay, refreshing and leaderboard requests', async () => {
  const handler = authenticated(vi.fn())
  const sync = endpoint('personal-sync', handler)
  const profile = endpoint('inventory', handler)
  const board = endpoint('cup-leaderboard', handler)
  const refresh = endpoint('auth/refresh', () => response(200))
  for (let page = 0; page < 50; page++) {
    const batch = await Promise.all([sync('GET'), sync('GET'), sync('GET'), sync('GET'), sync(), sync(), profile('GET'), board('GET'), refresh()])
    expect(batch.every(reply => reply.status === 200)).toBe(true)
  }
  expect((await endpoint('weekly-cup/attempt', handler)()).status).toBe(200)
})

it('keeps proof denials retryable and treats all session IDs and both proof routes as a single player budget', async () => {
  const verify = vi.fn()
  const ranked = endpoint('ranked/sessions/{sessionId}/proof', authenticated(verify))
  const owned = endpoint('ghost-verification/sessions/{sessionId}/proof', authenticated(verify))
  for (let i = 0; i < 10; i++) expect((await ranked()).status).toBe(200)
  expect(await owned()).toMatchObject({ status: 429, headers: { 'Retry-After': '6' }, jsonBody: { reason: 'verification-busy' } })
  expect(verify).toHaveBeenCalledTimes(10)
  expect((await endpoint('weekly-cup/attempt', authenticated(verify))()).status).toBe(200)
})

it('bounds ongoing Arcade work before parsing, isolates reads, and returns capacity on every exit', async () => {
  const held = Promise.withResolvers<void>()
  const handler = vi.fn(async () => { await held.promise; return response(200) })
  const post = endpoint('arcade', handler)
  const read = endpoint('arcade', () => response(200))
  const jobs = Array.from({ length: policies.arcade.concurrent }, () => post())
  try {
    expect(await post('POST', { 'client-ip': '192.0.2.5' })).toMatchObject({ status: 429, headers: { 'Retry-After': '1' } })
    expect(handler).toHaveBeenCalledTimes(policies.arcade.concurrent)
    expect((await read('GET')).status).toBe(200)
  } finally {
    held.resolve()
    await Promise.all(jobs)
  }
  handler.mockRejectedValueOnce(new Error('cancelled'))
  await expect(post()).rejects.toThrow('cancelled')
  const next = await Promise.all(Array.from({ length: policies.arcade.concurrent }, () => post()))
  expect(next.every(item => item.status === 200)).toBe(true)
})

it('preserves existing durable quota responses and leaves function-key endpoints outside the player guard', async () => {
  const existing = response(429, { error: 'Daily quota reached.' })
  const refresh = endpoint('auth/refresh', () => existing)
  expect(await refresh()).toBe(existing)
  const work = endpoint('tracks/public', () => response(200), 'function')
  for (let i = 0; i <= policies.publish.network.burst; i++) expect((await work()).status).toBe(200)
})

it('bounds key storage and evicts stale identities without extending the wait for an active player', () => {
  const limit = new RequestBudget(2)
  const rate = { perMinute: 60, burst: 1 }
  expect(limit.retrySeconds('route', 'a', rate, 0)).toBe(0)
  expect(limit.retrySeconds('route', 'b', rate, 0)).toBe(0)
  expect(limit.retrySeconds('route', 'a', rate, 800)).toBe(1)
  expect(limit.retrySeconds('route', 'c', rate, 800)).toBe(0)
  expect(limit.retrySeconds('route', 'a', rate, 999)).toBe(1)
  expect(limit.retrySeconds('route', 'b', rate, 999)).toBe(0)
  expect(limit.retrySeconds('route', 'a', rate, 1000)).toBe(0)
})

it('keeps high-volume or provider routes out of unrelated player budgets', () => {
  expect(trafficFor('/api/trackforge/tracks/backup', 'POST')).toBe('backup')
  expect(trafficFor('/api/trackforge/tracks/public', 'GET')).toBe('browse')
  expect(trafficFor('/api/trackforge/driver-drift-finish', 'POST')).toBe('drift')
  expect(trafficFor('/api/trackforge/racer-art/{id}/{revision}/{slot}', 'GET')).toBe('artwork')
  expect(trafficFor('/api/trackforge/billing/notifications/play', 'POST')).toBe('provider')
  expect(trafficFor('/api/trackforge/billing/webhook', 'POST')).toBe('provider')
  expect(trafficFor('/api/trackforge/admin/session/refresh', 'POST')).toBe('admin')
  expect(trafficFor('/api/trackforge/new-feature', 'GET')).toBe('game')
})
