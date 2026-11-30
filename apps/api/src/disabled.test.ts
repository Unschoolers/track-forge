import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { handler, sessionHandler, connectivityHandler } from './index.js'
import { getConfig } from './config.js'
import { gameUser } from './auth.js'
import { readProgress, initializeProgress, changeProgress, checkPlayersConnectivity } from './repository.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('./config.js', () => ({ getConfig: vi.fn() }))
vi.mock('./auth.js', () => ({ gameUser: vi.fn() }))
vi.mock('./repository.js', () => ({
  readProgress: vi.fn(), initializeProgress: vi.fn(), changeProgress: vi.fn(), checkPlayersConnectivity: vi.fn(),
}))

afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })

describe('disabled cloud progression', () => {
  it.each([undefined, 'false', '0', 'TRUE'])('fails closed for flag %s', async flag => {
    vi.stubEnv('TRACKFORGE_ENABLED', flag)
    for (const action of ['inventory', 'initialize', 'claim', 'paint', 'outfit', 'events'] as const) {
      for (const method of ['GET', 'POST', 'OPTIONS']) {
        const request = { method } as HttpRequest
        const result = await handler(action)(request, {} as InvocationContext)
        expect(result.status).toBe(404)
        expect(result.jsonBody).toEqual({ error: 'Not found.' })
      }
    }
    for (const dependency of [getConfig, gameUser, readProgress, initializeProgress, changeProgress]) {
      expect(dependency).not.toHaveBeenCalled()
    }
  })
})

it('keeps sign-in separately disabled and never enables inventory with auth preview', async () => {
  const context = { error: vi.fn() } as unknown as InvocationContext
  const request = { method: 'GET', headers: new Headers() } as HttpRequest
  vi.stubEnv('TRACKFORGE_ENABLED', 'false')
  vi.stubEnv('TRACKFORGE_AUTH_PREVIEW_ENABLED', 'false')
  expect((await sessionHandler(request, context)).status).toBe(404)
  expect(gameUser).not.toHaveBeenCalled()
  vi.stubEnv('TRACKFORGE_AUTH_PREVIEW_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'client' })
  vi.mocked(gameUser).mockResolvedValue('123')
  expect((await sessionHandler(request, context)).jsonBody).toEqual({ userId: '123', progress: null, authOnly: true })
  expect((await handler('initialize')(request, context)).status).toBe(404)
  expect(initializeProgress).not.toHaveBeenCalled()
  expect(readProgress).not.toHaveBeenCalled()
})

it('reports the read-only connectivity probe without exposing storage details', async () => {
  const context = { error: vi.fn() } as unknown as InvocationContext
  const request = {} as HttpRequest
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'client' })
  vi.mocked(checkPlayersConnectivity).mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('database details'))
  expect((await connectivityHandler(request, context)).jsonBody).toEqual({ cosmos: 'ok' })
  const failure = await connectivityHandler(request, context)
  expect(failure.status).toBe(503)
  expect(failure.jsonBody).toEqual({ cosmos: 'unavailable' })
  expect(readProgress).not.toHaveBeenCalled()
  expect(changeProgress).not.toHaveBeenCalled()
})

it('derives the account partition exclusively from the verified Google subject', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_LEGACY_IMPORT_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_LEGACY_IMPORT_USERS', '123')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'client' })
  vi.mocked(gameUser).mockResolvedValue('123')
  const request = { method: 'POST', headers: new Headers(), text: async () => JSON.stringify({ userId: 'victim', legacy: { version: 3 } }) } as unknown as HttpRequest
  const context = { error: vi.fn() } as unknown as InvocationContext
  await handler('initialize')(request, context)
  expect(initializeProgress).toHaveBeenCalledWith(expect.anything(), '123', expect.any(Number), { version: 3 })
  vi.clearAllMocks()
  vi.stubEnv('TRACKFORGE_LEGACY_IMPORT_USERS', '456')
  expect((await handler('initialize')(request, context)).status).toBe(403)
  expect(initializeProgress).not.toHaveBeenCalled()
})

it('keeps the seasonal catalog separately gated before authentication or storage access', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_EVENTS_ENABLED', 'false')
  const result = await handler('events')({ method: 'GET' } as HttpRequest, {} as InvocationContext)
  expect(result.status).toBe(404)
  expect(gameUser).not.toHaveBeenCalled()
  expect(readProgress).not.toHaveBeenCalled()
})
