import { FORGE_PASS, forgeSpinSourceId } from '../../../src/domain/progression/forgePass.js'
import { periodIds } from '../../../src/domain/progression/quests.js'
import { createProgress } from '../src/progression/progress.js'
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { handler, sessionHandler, connectivityHandler } from '../src/index.js'
import { getConfig } from '../src/infrastructure/config.js'
import { gamePrincipal } from '../src/auth/auth.js'
import { eligibleChallengeAnnouncements } from '../src/admin/adminInboxStore.js'
import { readProgress, initializeProgress, changeProgress, checkPlayersConnectivity, commitVerifiedActivity, ensurePaintLedger, changeProgressWithReceipt, listPaintTransactions } from '../src/progression/repository.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn(), timer: vi.fn() } }))
vi.mock('../src/cups/featuredPaintResolution.js', () => ({ resolveFeaturedPaintCar: vi.fn(async () => 'green') }))
vi.mock('../src/infrastructure/config.js', () => ({ getConfig: vi.fn() }))
vi.mock('../src/auth/auth.js', () => ({ gamePrincipal: vi.fn() }))
vi.mock('../src/admin/adminInboxStore.js', async importOriginal => ({ ...await importOriginal<typeof import('../src/admin/adminInboxStore.js')>(), eligibleChallengeAnnouncements: vi.fn() }))
vi.mock('../src/progression/repository.js', () => ({
  readProgress: vi.fn(), ensurePaintLedger: vi.fn(), changeProgressWithReceipt: vi.fn(), listPaintTransactions: vi.fn(), initializeProgress: vi.fn(), changeProgress: vi.fn(), checkPlayersConnectivity: vi.fn(), commitVerifiedActivity: vi.fn(),
}))

afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })

describe('disabled cloud progression', () => {
  it.each([undefined, 'false', '0', 'TRUE'])('fails closed for flag %s', async flag => {
    vi.stubEnv('TRACKFORGE_ENABLED', flag)
    for (const action of ['inventory', 'initialize', 'claim', 'paint', 'outfit', 'events', 'activity', 'paint-history', 'forge-pass/spin'] as const) {
      for (const method of ['GET', 'POST', 'OPTIONS']) {
        const request = { method, headers: new Headers(), query: new URLSearchParams() } as HttpRequest
        const result = await handler(action)(request, {} as InvocationContext)
        expect(result.status).toBe(method === 'OPTIONS' ? 204 : 503)
        if (method !== 'OPTIONS') expect(result.jsonBody).toEqual({ error: 'Cloud service temporarily unavailable.' })
      }
    }
    for (const dependency of [getConfig, gamePrincipal, readProgress, initializeProgress, changeProgress, commitVerifiedActivity, ensurePaintLedger, changeProgressWithReceipt, listPaintTransactions]) {
      expect(dependency).not.toHaveBeenCalled()
    }
  })
})

it.each([undefined, 'false', 'true'])('always advertises Friends and challenges when cloud sign-in is enabled, regardless of legacy flags %s', async legacyFlag => {
  vi.stubEnv('TRACKFORGE_FRIENDS_ENABLED', legacyFlag)
  vi.stubEnv('TRACKFORGE_TRACK_CHALLENGES_ENABLED', legacyFlag)
  const context = { error: vi.fn() } as unknown as InvocationContext
  const request = { method: 'GET', headers: new Headers(), query: new URLSearchParams() } as HttpRequest
  vi.stubEnv('TRACKFORGE_ENABLED', 'false')
  expect((await sessionHandler(request, context)).status).toBe(503)
  expect(gamePrincipal).not.toHaveBeenCalled()
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'client' })
  vi.mocked(gamePrincipal).mockResolvedValue({ userId: '123', kind: 'registered' })
  expect((await sessionHandler(request, context)).jsonBody).toEqual({ userId: '123', accountKind: 'registered', progress: null, authOnly: true, inventoryEnabled: true, inboxAllowed: true, trackChallengesAllowed: true, friendsAllowed: true })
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
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'client' })
  vi.mocked(gamePrincipal).mockResolvedValue({ userId: '123', kind: 'registered' })
  const request = { method: 'POST', headers: new Headers(), query: new URLSearchParams(), text: async () => JSON.stringify({ userId: 'victim' }) } as unknown as HttpRequest
  const context = { error: vi.fn() } as unknown as InvocationContext
  await handler('initialize')(request, context)
  expect(initializeProgress).toHaveBeenCalledWith(expect.anything(), '123', expect.any(Number))
  vi.clearAllMocks()
  vi.mocked(gamePrincipal).mockResolvedValue({ userId: '456', kind: 'registered' })
  expect((await handler('initialize')(request, context)).status).toBe(200)
  expect(initializeProgress).toHaveBeenCalledWith(expect.anything(), '456', expect.any(Number))
})

it('returns an empty event catalog when no events are configured', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_EVENT_CATALOG', '[]')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'client' })
  vi.mocked(gamePrincipal).mockResolvedValue({ userId: '123', kind: 'registered' })
  vi.mocked(readProgress).mockResolvedValue(null)
  const request = { method: 'GET', headers: new Headers(), query: new URLSearchParams() } as HttpRequest
  vi.mocked(eligibleChallengeAnnouncements).mockResolvedValue([])
  const context = { error: vi.fn() } as unknown as InvocationContext
  expect((await handler('events')(request, context)).jsonBody).toEqual({ events: [], liveEvents: [] })
  expect(eligibleChallengeAnnouncements).toHaveBeenCalledWith(expect.anything(), '123', expect.any(Number))
  expect(context.error).not.toHaveBeenCalled()
})

it('answers CORS preflights only for the configured game origins', async () => {
  const root = new URL('../../../', import.meta.url)
  const capacitor = JSON.parse(readFileSync(new URL('capacitor.config.json', root), 'utf8'))
  const origin = `${capacitor.server.androidScheme}://${capacitor.server.hostname}`
  const local = JSON.parse(readFileSync(new URL('apps/api/local.settings.json.example', root), 'utf8'))
  const desktopOrigin = 'http://tauri.localhost'
  const browserOrigin = 'https://wheeligans.whatfees.ca'
  expect(local.Values.TRACKFORGE_ALLOWED_ORIGINS).toBe(origin)
  vi.stubEnv('TRACKFORGE_ALLOWED_ORIGINS', origin)
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  const context = { error: vi.fn() } as unknown as InvocationContext
  const preflight = (requestOrigin: string) => ({
    method: 'OPTIONS', query: new URLSearchParams(), headers: new Headers({
      origin: requestOrigin,
      'access-control-request-method': 'GET',
      'access-control-request-headers': 'authorization',
    }),
  }) as HttpRequest
  const accepted = await sessionHandler(preflight(origin), context)
  expect(accepted.status).toBe(204)
  expect(accepted.headers).toMatchObject({
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-TrackForge-Client, X-TrackForge-Installation, X-TrackForge-Shop',
  })
  expect((await sessionHandler(preflight('https://untrusted.example'), context)).status).toBe(403)
  expect((await handler('inventory')(preflight(origin), context)).status).toBe(204)
  expect((await sessionHandler(preflight(desktopOrigin), context)).status).toBe(403)
  expect((await sessionHandler(preflight(browserOrigin), context)).status).toBe(403)
  vi.stubEnv('TRACKFORGE_ALLOWED_ORIGINS', `${origin},${desktopOrigin},${browserOrigin}`)
  expect(await sessionHandler(preflight(desktopOrigin), context)).toMatchObject({
    status: 204, headers: { 'Access-Control-Allow-Origin': desktopOrigin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-TrackForge-Client, X-TrackForge-Installation, X-TrackForge-Shop' },
  })
  expect((await handler('inventory')(preflight(desktopOrigin), context)).status).toBe(204)
  expect((await sessionHandler(preflight(origin), context)).status).toBe(204)
  expect(await sessionHandler(preflight(browserOrigin), context)).toMatchObject({
    status: 204, headers: { 'Access-Control-Allow-Origin': browserOrigin },
  })
  for (const forbidden of ['https://untrusted.example', 'https://tauri.localhost', 'https://html-classic.itch.zone',
    'https://unschoolers.itch.io', `${browserOrigin}/game`, 'null', '*']) {
    expect((await sessionHandler(preflight(forbidden), context)).status).toBe(403)
  }
  expect(gamePrincipal).not.toHaveBeenCalled()
  expect(readProgress).not.toHaveBeenCalled()
  vi.stubEnv('TRACKFORGE_ENABLED', 'false')
  expect((await sessionHandler(preflight(origin), context)).status).toBe(204)
  const maintenance = await sessionHandler({ method: 'GET', headers: new Headers({ origin }), query: new URLSearchParams() } as HttpRequest, context)
  expect(maintenance).toMatchObject({ status: 503, jsonBody: { error: 'Cloud service temporarily unavailable.' },
    headers: { 'Access-Control-Allow-Origin': origin } })
  expect((await sessionHandler(preflight('https://untrusted.example'), context)).status).toBe(403)
  expect(gamePrincipal).not.toHaveBeenCalled()
})

it('advertises inventory availability only when explicitly enabled without reading player data', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'client' })
  vi.mocked(gamePrincipal).mockResolvedValue({ userId: '123', kind: 'registered' })
  const request = { method: 'GET', headers: new Headers(), query: new URLSearchParams() } as HttpRequest
  const context = { error: vi.fn() } as unknown as InvocationContext
  expect((await sessionHandler(request, context)).jsonBody).toEqual({ userId: '123', accountKind: 'registered', progress: null, authOnly: true, inventoryEnabled: true, inboxAllowed: true, trackChallengesAllowed: true, friendsAllowed: true })
  expect(readProgress).not.toHaveBeenCalled()
  expect(initializeProgress).not.toHaveBeenCalled()
})

it('advertises ranked racing only when the existing submission gate is enabled', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'client' })
  vi.mocked(gamePrincipal).mockResolvedValue({ userId: '123', kind: 'registered' })
  vi.mocked(ensurePaintLedger).mockResolvedValue(null)
  const request = { method: 'GET', headers: new Headers(), query: new URLSearchParams() } as HttpRequest
  const context = { error: vi.fn() } as unknown as InvocationContext
  vi.stubEnv('TRACKFORGE_RANKED_ENABLED', 'false')
  expect((await handler('inventory')(request, context)).jsonBody).not.toHaveProperty('rankedRacingAllowed')
  vi.stubEnv('TRACKFORGE_RANKED_ENABLED', 'true')
  expect((await handler('inventory')(request, context)).jsonBody).toHaveProperty('rankedRacingAllowed', true)
})

it('advertises Cup practice only to the authenticated configured owner', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID', 'admin-audience')
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_SUB', '123')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'client' })
  vi.mocked(ensurePaintLedger).mockResolvedValue(null)
  const request = { method: 'GET', headers: new Headers(), query: new URLSearchParams() } as HttpRequest
  const context = { error: vi.fn() } as unknown as InvocationContext
  vi.mocked(gamePrincipal).mockResolvedValue({ userId: '123', kind: 'registered' })
  const owner = (await handler('inventory')(request, context)).jsonBody
  expect(owner).toHaveProperty('cupPracticeAllowed', true)
  expect(owner).not.toHaveProperty('featureLab')
  vi.mocked(gamePrincipal).mockResolvedValue({ userId: '456', kind: 'registered' })
  expect((await handler('inventory')(request, context)).jsonBody).not.toHaveProperty('cupPracticeAllowed')
})

it('advertises private sync without accepting offline inventory imports', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'client' })
  vi.mocked(ensurePaintLedger).mockResolvedValue(null)
  const request = { method: 'GET', headers: new Headers(), query: new URLSearchParams() } as HttpRequest
  const context = { error: vi.fn() } as unknown as InvocationContext
  for (const userId of ['123', '456']) {
    vi.mocked(gamePrincipal).mockResolvedValue({ userId, kind: 'registered' })
    expect((await handler('inventory')(request, context)).jsonBody).toEqual({ userId, accountKind: 'registered', progress: null, trackBackupsAllowed: true, personalRecordsAllowed: true, inboxAllowed: true, trackChallengesAllowed: true, friendsAllowed: true })
  }
  expect(initializeProgress).not.toHaveBeenCalled()
})


it('accepts casual activity only for the authenticated player and rejects invalid events', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' })
  vi.mocked(gamePrincipal).mockResolvedValue({ userId: '123', kind: 'registered' })
  const activity = { id: 'race-123', occurredAt: Date.now() - 1000, event: { kind: 'race', activities: ['finish', 'win'] } }
  const context = { error: vi.fn() } as unknown as InvocationContext
  const request = (body: unknown) => ({ method: 'POST', headers: new Headers(), query: new URLSearchParams(), text: async () => JSON.stringify(body) }) as unknown as HttpRequest
  expect((await handler('activity')(request(activity), context)).status).toBe(426)
  expect(commitVerifiedActivity).not.toHaveBeenCalled()
  expect((await handler('activity')(request({ ...activity, economyProtocol: 1, userId: 'other' }), context)).status).toBe(200)
  expect(commitVerifiedActivity).toHaveBeenCalledWith(expect.anything(), '123', expect.any(Number), activity, true)
  expect((await handler('activity')(request({ ...activity, economyProtocol: 1, event: { kind: 'race', activities: ['paint'] } }), context)).status).toBe(400)
  expect(commitVerifiedActivity).toHaveBeenCalledTimes(1)
})


it('rejects unsigned offline wallet initialization', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'client' })
  vi.mocked(gamePrincipal).mockResolvedValue({ userId: '123', kind: 'registered' })
  vi.mocked(readProgress).mockResolvedValue(null)
  const request = { method: 'POST', headers: new Headers(), query: new URLSearchParams(), text: async () => JSON.stringify({ legacy: { version: 3 } }) } as unknown as HttpRequest
  expect((await handler('initialize')(request, { error: vi.fn() } as unknown as InvocationContext)).status).toBe(400)
  expect(initializeProgress).not.toHaveBeenCalled()
})


it('scopes paint history to the verified account and rejects invalid cursors', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'client' })
  vi.mocked(gamePrincipal).mockResolvedValue({ userId: '123', kind: 'registered' })
  vi.mocked(listPaintTransactions).mockResolvedValue({ items: [] })
  const context = { error: vi.fn() } as unknown as InvocationContext
  const request = (query: string) => ({ method: 'GET', headers: new Headers(), query: new URLSearchParams(query) }) as unknown as HttpRequest
  expect((await handler('paint-history')(request('before=10&userId=victim'), context)).jsonBody).toEqual({ items: [] })
  expect(listPaintTransactions).toHaveBeenCalledWith(expect.anything(), '123', expect.any(Number), 10, 1)
  expect((await handler('paint-history')(request('v=2'), context)).status).toBe(200)
  expect(listPaintTransactions).toHaveBeenLastCalledWith(expect.anything(), '123', expect.any(Number), undefined, 2)
  expect((await handler('paint-history')(request('v=2&v=1'), context)).status).toBe(400)
  expect((await handler('paint-history')(request('before=NaN'), context)).status).toBe(400)
  expect(listPaintTransactions).toHaveBeenCalledTimes(2)
})


it('advertises guest capabilities and rejects locked cosmetics before progression storage', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_RANKED_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'client' })
  vi.mocked(gamePrincipal).mockResolvedValue({ userId: 'guest_123', kind: 'guest' })
  vi.mocked(ensurePaintLedger).mockResolvedValue(null)
  const context = { error: vi.fn() } as unknown as InvocationContext
  const request = { method: 'GET', headers: new Headers(), query: new URLSearchParams() } as HttpRequest
  expect((await sessionHandler(request, context)).jsonBody).toMatchObject({ accountKind: 'guest', inboxAllowed: false, trackChallengesAllowed: false, friendsAllowed: false })
  expect((await handler('inventory')(request, context)).jsonBody).toMatchObject({ accountKind: 'guest', trackBackupsAllowed: true, personalRecordsAllowed: true, friendsAllowed: false })
  expect((await handler('inventory')(request, context)).jsonBody).not.toHaveProperty('rankedRacingAllowed')
  expect((await handler('avatar')(request, context)).status).toBe(403)
  expect(changeProgressWithReceipt).not.toHaveBeenCalled()
})

it('blocks guest non-stock outfits before storage while allowing stock selection to reach revision checks', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'client' })
  vi.mocked(gamePrincipal).mockResolvedValue({ userId: 'guest_123', kind: 'guest' })
  const context = { error: vi.fn() } as unknown as InvocationContext
  const request = (outfitId: string) => ({ method: 'POST', headers: new Headers(), query: new URLSearchParams(), text: async () => JSON.stringify({ car: 'green', outfitId, expectedRevision: 1 }) }) as unknown as HttpRequest
  expect((await handler('outfit')(request('legendary-skin'), context)).status).toBe(403)
  expect(changeProgressWithReceipt).not.toHaveBeenCalled()
  vi.mocked(changeProgressWithReceipt).mockRejectedValueOnce(new Error('revision check reached'))
  expect((await handler('outfit')(request('green:stock-vehicle'), context)).status).toBe(500)
  expect(changeProgressWithReceipt).toHaveBeenCalledOnce()
})

it('rejects a guest Forge spin before any inventory mutation', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'client' })
  vi.mocked(gamePrincipal).mockResolvedValue({ userId: 'guest_123', kind: 'guest' })
  const request = { method: 'POST', headers: new Headers(), query: new URLSearchParams() } as HttpRequest
  const result = await handler('forge-pass/spin')(request, {} as InvocationContext)
  expect(result.status).toBe(403)
  expect(changeProgressWithReceipt).not.toHaveBeenCalled()
})

it('returns the authenticated player’s Forge color, receipt and refreshed account together', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'client' })
  vi.mocked(gamePrincipal).mockResolvedValue({ userId: '123', kind: 'registered' })
  const spin = { seasonId: FORGE_PASS.id, day: 1, lane: 'founder' } as const
  const sourceId = forgeSpinSourceId(spin)
  const request = (body: unknown) => ({ method: 'POST', headers: new Headers(), query: new URLSearchParams(), text: async () => JSON.stringify(body) }) as unknown as HttpRequest
  const context = { error: vi.fn() } as unknown as InvocationContext
  const send = handler('forge-pass/spin')
  expect((await send(request({ ...spin, userId: 'other' }), context)).status).toBe(400)
  expect(changeProgressWithReceipt).not.toHaveBeenCalled()
  vi.mocked(changeProgressWithReceipt).mockImplementationOnce(async (_config, userId, change) => {
    const progress = change({ ...createProgress(userId, FORGE_PASS.startsAt),
      forgePass: { seasonId: spin.seasonId, days: [periodIds(FORGE_PASS.startsAt).daily], spins: [] } })
    const color = progress.forgePass?.spins[0]?.color
    if (!color) throw new Error('Missing awarded color')
    return { progress, transaction: { id: `paint:${sourceId}`, kind: 'paint-transaction', type: 'live-event-reward', sourceId,
      sequence: 2, schemaVersion: 1, economyVersion: 1, delta: { [color]: 1 }, timestamp: Date.now() } }
  })
  const result = await send(request(spin), context)
  expect(changeProgressWithReceipt).toHaveBeenCalledWith(expect.anything(), '123', expect.any(Function), { type: 'live-event-reward', sourceId }, expect.any(Number))
  expect(result.jsonBody).not.toHaveProperty('progress.forgePass')
  expect(result).toMatchObject({ status: 200, jsonBody: { userId: '123', accountKind: 'registered', transaction: { sourceId },
    progress: { ledger: { balance: 1 }, featuredPaintCar: 'green', forgePassV2: { spins: [{ ...spin, color: expect.any(String) }] } } } })
})

it('requires background capability for selection and accepts an opted-in guest request', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'client' })
  vi.mocked(gamePrincipal).mockResolvedValue({ userId: 'guest_123', kind: 'guest' })
  vi.mocked(changeProgressWithReceipt).mockResolvedValue({ progress: createProgress('guest_123', Date.now()) })
  const context = { error: vi.fn() } as unknown as InvocationContext
  const request = (query: string) => ({ method: 'POST', headers: new Headers(), query: new URLSearchParams(query),
    text: async () => JSON.stringify({ backgroundId: null, expectedRevision: 1 }) }) as unknown as HttpRequest
  expect((await handler('season-background')(request(''), context)).status).toBe(426)
  expect(changeProgressWithReceipt).not.toHaveBeenCalled()
  expect((await handler('season-background')(request('backgrounds=1'), context)).status).toBe(200)
  expect(changeProgressWithReceipt).toHaveBeenCalledOnce()
})
