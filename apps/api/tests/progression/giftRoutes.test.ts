import type { HttpRequest, InvocationContext } from '@azure/functions'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { HttpError } from '../../src/http/http.js'
import { giftHandler } from '../../src/progression/giftRoutes.js'
import { GiftUnavailableError } from '../../src/progression/giftReceipt.js'

const mocks = vi.hoisted(() => ({
  user: vi.fn(), config: vi.fn(), history: vi.fn(), claim: vi.fn(), project: vi.fn(), log: vi.fn(),
}))

vi.mock('../../src/auth/auth.js', () => ({ gameUser: mocks.user }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: mocks.config }))
vi.mock('../../src/infrastructure/monitoredFunctions.js', () => ({ registerHttp: vi.fn() }))
vi.mock('../../src/infrastructure/backendException.js', () => ({ logBackendException: mocks.log }))
vi.mock('../../src/progression/giftDispatch.js', () => ({ claimGift: mocks.claim }))
vi.mock('../../src/progression/giftHistory.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/progression/giftHistory.js')>(),
  listGiftHistory: mocks.history, publicGift: mocks.project,
}))

const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' }
const key = 'a'.repeat(32)
const cursor = 'b'.repeat(128)
const context = { error: vi.fn() } as unknown as InvocationContext

function request(method = 'GET', query = 'v=1', body = '', origin?: string, includeLightTrails = false): HttpRequest {
  return {
    method, query: new URLSearchParams(query),
    headers: new Headers({ ...(origin ? { origin } : {}), ...(includeLightTrails ? { 'X-TrackForge-Shop': '2' } : {}) }),
    text: async () => body,
  } as unknown as HttpRequest
}

beforeEach(() => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_ALLOWED_ORIGINS', 'https://game.example')
  mocks.config.mockReturnValue(config)
  mocks.user.mockResolvedValue('123')
  mocks.history.mockResolvedValue({ items: [] })
})

afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks() })

it('handles preflight with the existing origin policy before authentication', async () => {
  const result = await giftHandler(request('OPTIONS', '', '', 'https://game.example'), context)
  expect(result).toMatchObject({ status: 204, headers: { 'Access-Control-Allow-Origin': 'https://game.example' } })
  expect((await giftHandler(request('OPTIONS', '', '', 'https://evil.example'), context)).status).toBe(403)
  expect(mocks.user).not.toHaveBeenCalled()
})

it('enforces cloud availability and propagates authentication guards', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'false')
  expect((await giftHandler(request(), context)).status).toBe(503)
  expect(mocks.user).not.toHaveBeenCalled()
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  for (const status of [401, 426, 409]) {
    mocks.user.mockRejectedValueOnce(new HttpError(status, 'Access denied.'))
    expect((await giftHandler(request(), context)).status).toBe(status)
  }
  expect(mocks.history).not.toHaveBeenCalled()
  expect(mocks.claim).not.toHaveBeenCalled()
})

it.each(['', 'v=3', 'v=1&v=1', 'v=1&v=2', 'v=1&cursor=', 'v=1&cursor=bad',
  `v=1&cursor=${cursor}&cursor=${cursor}`, 'v=1&userId=456'])(
  'rejects invalid or ambiguous query %s', async query => {
    expect((await giftHandler(request('GET', query), context)).status).toBe(400)
    expect(mocks.history).not.toHaveBeenCalled()
    expect(mocks.claim).not.toHaveBeenCalled()
  },
)

it('uses only the authenticated identity for paginated history', async () => {
  const result = await giftHandler(request('GET', `v=1&cursor=${cursor}`), context)
  expect(result).toMatchObject({ status: 200, jsonBody: { items: [] } })
  expect(mocks.history).toHaveBeenCalledWith(config, '123', expect.any(Number), cursor, true)
  expect(mocks.claim).not.toHaveBeenCalled()
})

it.each(['null', '[]', '{', '{}', '{"key":"bad"}',
  JSON.stringify({ key, userId: '456' }), JSON.stringify({ key, kind: 'paint-gift' }),
  JSON.stringify({ key, status: 'claimed' }), JSON.stringify({ key, selection: 'red' })])(
  'rejects malformed or client-selected claim data %s', async body => {
    expect((await giftHandler(request('POST', 'v=1', body), context)).status).toBe(400)
    expect(mocks.claim).not.toHaveBeenCalled()
  },
)

it('rejects a cursor on claims and bounds request bodies', async () => {
  expect((await giftHandler(request('POST', `v=1&cursor=${cursor}`, JSON.stringify({ key })), context)).status).toBe(400)
  expect((await giftHandler(request('POST', 'v=1', 'x'.repeat(20000)), context)).status).toBe(413)
  expect(mocks.claim).not.toHaveBeenCalled()
})

it('returns the committed public projection on retries using the authenticated recipient', async () => {
  const record = { key, status: 'claimed', userId: '123' }
  const gift = { key, status: 'claimed' }
  mocks.claim.mockResolvedValue(record)
  mocks.project.mockReturnValue(gift)
  const post = request('POST', 'v=1', JSON.stringify({ key }))
  for (let attempt = 0; attempt < 2; attempt++) {
    expect(await giftHandler(post, context)).toMatchObject({ status: 200, jsonBody: { gift } })
  }
  expect(mocks.claim).toHaveBeenCalledTimes(2)
  expect(mocks.claim).toHaveBeenCalledWith(config, '123', key, expect.any(Number))
  expect(mocks.project).toHaveBeenCalledWith(record, expect.any(Number))
  expect(mocks.history).not.toHaveBeenCalled()
})

it('keeps domain failures and hides infrastructure details', async () => {
  mocks.claim.mockRejectedValueOnce(new HttpError(404, 'Gift not found.'))
  const post = request('POST', 'v=1', JSON.stringify({ key }))
  expect(await giftHandler(post, context)).toMatchObject({ status: 404, jsonBody: { error: 'Gift not found.' } })
  mocks.history.mockRejectedValueOnce(new Error('private storage detail'))
  expect(await giftHandler(request(), context)).toMatchObject({ status: 503, jsonBody: { error: 'Gifts unavailable.' } })
  expect(mocks.log).toHaveBeenCalled()
})

it('rejects unsupported methods', async () => {
  expect((await giftHandler(request('DELETE'), context)).status).toBe(405)
  expect(mocks.claim).not.toHaveBeenCalled()
})

it('never substitutes a client identity for the authenticated recipient', async () => {
  mocks.user.mockResolvedValueOnce('456')
  mocks.claim.mockRejectedValueOnce(new HttpError(404, 'Gift not found.'))
  const post = request('POST', 'v=1', JSON.stringify({ key }))
  expect((await giftHandler(post, context)).status).toBe(404)
  expect(mocks.claim).toHaveBeenCalledWith(config, '456', key, expect.any(Number))
  expect(mocks.project).not.toHaveBeenCalled()
})

it.each([false, true])('opts history and claims into shop gifts and advertises Light trails support %s', async includeLightTrails => {
  const gift = { key, rewardKind: 'shop-coins', status: 'claimed', quantity: 75 }
  mocks.claim.mockResolvedValue(gift)
  mocks.project.mockReturnValue(gift)
  expect((await giftHandler(request('GET', 'v=2', '', undefined, includeLightTrails), context)).status).toBe(200)
  expect(mocks.history).toHaveBeenCalledWith(config, '123', expect.any(Number), undefined, { version: 2, includePendingCount: true, includeLightTrails })
  expect(await giftHandler(request('POST', 'v=2', JSON.stringify({ key }), undefined, includeLightTrails), context))
    .toMatchObject({ status: 200, jsonBody: { gift } })
  expect(mocks.claim).toHaveBeenCalledWith(config, '123', key, expect.any(Number), { version: 2, includeLightTrails })
  expect(mocks.project).toHaveBeenCalledWith(gift, expect.any(Number), 2)
})

it.each([[1, 410], [2, 404]])('uses the v%s contract for an expired or revoked gift', async (version, status) => {
  mocks.claim.mockRejectedValueOnce(new GiftUnavailableError())
  const post = request('POST', `v=${version}`, JSON.stringify({ key }))
  expect(await giftHandler(post, context)).toMatchObject({
    status, jsonBody: { error: 'Gift is no longer available.' },
  })
  expect(mocks.project).not.toHaveBeenCalled()
})

it('preserves v2 account deletion independently of gift eligibility', async () => {
  const deletion = new HttpError(410, 'This account is being deleted.')
  mocks.user.mockRejectedValueOnce(deletion)
  const post = request('POST', 'v=2', JSON.stringify({ key }))
  await expect(giftHandler(post, context)).resolves.toMatchObject({ status: 410, jsonBody: { error: deletion.message } })
  expect(mocks.claim).not.toHaveBeenCalled()
  mocks.claim.mockRejectedValueOnce(deletion)
  await expect(giftHandler(post, context)).resolves.toMatchObject({ status: 410, jsonBody: { error: deletion.message } })
  expect(mocks.project).not.toHaveBeenCalled()
})
