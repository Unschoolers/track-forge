import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { handler, sessionHandler, connectivityHandler } from './index.js'
import { getConfig } from './config.js'
import { gameUser } from './auth.js'
import { readProgress, initializeProgress, changeProgress, checkPlayersConnectivity, commitVerifiedActivity } from './repository.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('./config.js', () => ({ getConfig: vi.fn() }))
vi.mock('./auth.js', () => ({ gameUser: vi.fn() }))
vi.mock('./repository.js', () => ({
  readProgress: vi.fn(), initializeProgress: vi.fn(), changeProgress: vi.fn(), checkPlayersConnectivity: vi.fn(), commitVerifiedActivity: vi.fn(),
}))

afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })

describe('disabled cloud progression', () => {
  it.each([undefined, 'false', '0', 'TRUE'])('fails closed for flag %s', async flag => {
    vi.stubEnv('TRACKFORGE_ENABLED', flag)
    for (const action of ['inventory', 'initialize', 'claim', 'paint', 'outfit', 'events', 'activity'] as const) {
      for (const method of ['GET', 'POST', 'OPTIONS']) {
        const request = { method } as HttpRequest
        const result = await handler(action)(request, {} as InvocationContext)
        expect(result.status).toBe(404)
        expect(result.jsonBody).toEqual({ error: 'Not found.' })
      }
    }
    for (const dependency of [getConfig, gameUser, readProgress, initializeProgress, changeProgress, commitVerifiedActivity]) {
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

it('keeps deployment CORS aligned with the Android WebView and permits only its preflight', async () => {
  const root = new URL('../../../', import.meta.url)
  const capacitor = JSON.parse(readFileSync(new URL('capacitor.config.json', root), 'utf8'))
  const origin = `${capacitor.server.androidScheme}://${capacitor.server.hostname}`
  const deployment = readFileSync(new URL('.github/workflows/deploy-api.yml', root), 'utf8')
  const local = JSON.parse(readFileSync(new URL('apps/api/local.settings.json.example', root), 'utf8'))
  expect(deployment).toContain(`TRACKFORGE_ALLOWED_ORIGINS=${origin} --output none`)
  expect(local.Values.TRACKFORGE_ALLOWED_ORIGINS).toBe(origin)
  vi.stubEnv('TRACKFORGE_ALLOWED_ORIGINS', origin)
  vi.stubEnv('TRACKFORGE_AUTH_PREVIEW_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_ENABLED', 'false')
  const context = { error: vi.fn() } as unknown as InvocationContext
  const preflight = (requestOrigin: string) => ({
    method: 'OPTIONS', headers: new Headers({
      origin: requestOrigin,
      'access-control-request-method': 'GET',
      'access-control-request-headers': 'authorization',
    }),
  }) as HttpRequest
  const accepted = await sessionHandler(preflight(origin), context)
  expect(accepted.status).toBe(204)
  expect(accepted.headers).toMatchObject({
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  })
  expect((await sessionHandler(preflight('https://untrusted.example'), context)).status).toBe(403)
  expect((await handler('inventory')(preflight(origin), context)).status).toBe(404)
  expect(gameUser).not.toHaveBeenCalled()
  expect(readProgress).not.toHaveBeenCalled()
})

it('advertises inventory availability only when explicitly enabled without reading player data', async () => {
  vi.stubEnv('TRACKFORGE_AUTH_PREVIEW_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'client' })
  vi.mocked(gameUser).mockResolvedValue('123')
  const request = { method: 'GET', headers: new Headers() } as HttpRequest
  const context = { error: vi.fn() } as unknown as InvocationContext
  expect((await sessionHandler(request, context)).jsonBody).toEqual({ userId: '123', progress: null, authOnly: true, inventoryEnabled: true })
  expect(readProgress).not.toHaveBeenCalled()
  expect(initializeProgress).not.toHaveBeenCalled()
})

it('advertises legacy import only to the verified allowlisted account', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_LEGACY_IMPORT_ENABLED', 'false')
  vi.stubEnv('TRACKFORGE_LEGACY_IMPORT_USERS', '123')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'client' })
  vi.mocked(gameUser).mockResolvedValue('123')
  vi.mocked(readProgress).mockResolvedValue(null)
  const request = { method: 'GET', headers: new Headers() } as HttpRequest
  const context = { error: vi.fn() } as unknown as InvocationContext
  expect((await handler('inventory')(request, context)).jsonBody).toEqual({ userId: '123', progress: null })
  vi.stubEnv('TRACKFORGE_LEGACY_IMPORT_ENABLED', 'true')
  expect((await handler('inventory')(request, context)).jsonBody).toEqual({ userId: '123', progress: null, legacyImportAllowed: true })
  vi.mocked(gameUser).mockResolvedValue('456')
  expect((await handler('inventory')(request, context)).jsonBody).toEqual({ userId: '456', progress: null })
  expect(initializeProgress).not.toHaveBeenCalled()
})


it('advertises private backups only when tracks are enabled for this verified subject', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_TRACKS_ENABLED', 'false')
  vi.stubEnv('TRACKFORGE_TRACK_PREVIEW_USERS', '123')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'client' })
  vi.mocked(gameUser).mockResolvedValue('123')
  vi.mocked(readProgress).mockResolvedValue(null)
  const request = { method: 'GET', headers: new Headers() } as HttpRequest
  const context = { error: vi.fn() } as unknown as InvocationContext
  expect((await handler('inventory')(request, context)).jsonBody).not.toHaveProperty('trackBackupsAllowed')
  vi.stubEnv('TRACKFORGE_TRACKS_ENABLED', 'true')
  expect((await handler('inventory')(request, context)).jsonBody).toMatchObject({ userId: '123', trackBackupsAllowed: true })
  vi.mocked(gameUser).mockResolvedValue('456')
  expect((await handler('inventory')(request, context)).jsonBody).not.toHaveProperty('trackBackupsAllowed')
})


it('accepts casual activity only for the authenticated player and rejects invalid events', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' })
  vi.mocked(gameUser).mockResolvedValue('123')
  const activity = { id: 'race-123', occurredAt: Date.now() - 1000, event: { kind: 'race', activities: ['finish', 'win'] } }
  const context = { error: vi.fn() } as unknown as InvocationContext
  const request = (body: unknown) => ({ method: 'POST', headers: new Headers(), text: async () => JSON.stringify(body) }) as unknown as HttpRequest
  expect((await handler('activity')(request({ ...activity, userId: 'other' }), context)).status).toBe(200)
  expect(commitVerifiedActivity).toHaveBeenCalledWith(expect.anything(), '123', expect.any(Number), activity, true)
  expect((await handler('activity')(request({ ...activity, event: { kind: 'race', activities: ['paint'] } }), context)).status).toBe(400)
  expect(commitVerifiedActivity).toHaveBeenCalledTimes(1)
})
