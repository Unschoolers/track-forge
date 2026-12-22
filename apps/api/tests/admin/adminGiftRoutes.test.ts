import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { ADMIN_ORIGIN, authorizeModerator } from '../../src/admin/adminIdentity.js'
import { adminGiftsHandler } from '../../src/admin/adminGiftRoutes.js'
import { giftRecipientToken } from '../../src/admin/adminGiftRecipient.js'
import { resolveChallengeRecipient } from '../../src/auth/playerNames.js'
import { HttpError } from '../../src/http/http.js'
import { getConfig } from '../../src/infrastructure/config.js'
import { issueGift, revokeGift } from '../../src/progression/giftDispatch.js'
import { listGiftHistory, publicGift } from '../../src/progression/giftHistory.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/admin/adminIdentity.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../../src/admin/adminIdentity.js')>()), authorizeModerator: vi.fn(),
}))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: vi.fn(() => ({ endpoint: 'test' })) }))
vi.mock('../../src/auth/playerNames.js', () => ({ resolveChallengeRecipient: vi.fn() }))
vi.mock('../../src/progression/giftDispatch.js', () => ({ issueGift: vi.fn(), revokeGift: vi.fn() }))
vi.mock('../../src/progression/giftHistory.js', async () => ({
  listGiftHistory: vi.fn(), publicGift: vi.fn(),
  isGiftHistoryCursor: (await import('../../../../src/domain/progression/giftWire.js')).isGiftHistoryCursor,
}))

const context = { error: vi.fn() } as unknown as InvocationContext
const request = (body: unknown, method = 'POST', origin = ADMIN_ORIGIN, query = '') => ({
  method, query: new URLSearchParams(query), headers: new Headers({ origin }), text: async () => JSON.stringify(body),
}) as unknown as HttpRequest
const recipient = { mode: 'name', value: 'Driver Name', token: giftRecipientToken('12345') }
const key = 'a'.repeat(32)
const cursor = 'b'.repeat(128)
const gift = { key, kind: 'paint' }
const issued = { privateUserId: '12345', key }
const view = { key, status: 'issued' }

beforeEach(() => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(resolveChallengeRecipient).mockResolvedValue('12345')
  vi.mocked(issueGift).mockResolvedValue(issued as unknown as Awaited<ReturnType<typeof issueGift>>)
  vi.mocked(revokeGift).mockResolvedValue(issued as unknown as Awaited<ReturnType<typeof revokeGift>>)
  vi.mocked(publicGift).mockReturnValue(view as unknown as ReturnType<typeof publicGift>)
})
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })

it('requires the exact origin and owner authorization before resolving recipients', async () => {
  expect(await adminGiftsHandler(request({}, 'POST', 'https://evil.example'), context)).toMatchObject({ status: 403 })
  expect(authorizeModerator).not.toHaveBeenCalled()
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(401, 'Unauthorized'))
  expect(await adminGiftsHandler(request({ action: 'issue', recipient, gift }), context)).toMatchObject({ status: 401 })
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'Forbidden'))
  expect(await adminGiftsHandler(request({ action: 'history', recipient }), context)).toMatchObject({ status: 403 })
  expect(resolveChallengeRecipient).not.toHaveBeenCalled()
  expect(issueGift).not.toHaveBeenCalled()
})

it('rejects changed or missing names without dispatching to a different player', async () => {
  vi.mocked(resolveChallengeRecipient).mockResolvedValueOnce('98765').mockResolvedValueOnce(null)
  for (const action of ['issue', 'history']) {
    expect(await adminGiftsHandler(request(action === 'issue' ? { action, recipient, gift } : { action, recipient }), context))
      .toMatchObject({ status: 409 })
  }
  expect(issueGift).not.toHaveBeenCalled()
  expect(listGiftHistory).not.toHaveBeenCalled()
})

it('rejects malformed actions, tokens, keys, cursors and extra fields', async () => {
  const bodies = [
    { action: 'issue', recipient: { ...recipient, token: 'wrong' }, gift },
    { action: 'issue', recipient, gift, extra: true },
    { action: 'issue', recipient, gift: null },
    { action: 'revoke', recipient, key: 'bad' },
    { action: 'history', recipient, cursor: 'x'.repeat(8193) },
    { action: 'history', recipient: { ...recipient, extra: true } },
    { action: 'history', recipient: { ...recipient, mode: 'id', value: 'bad' } },
  ]
  for (const body of bodies) expect(await adminGiftsHandler(request(body), context)).toMatchObject({ status: 400 })
  expect(issueGift).not.toHaveBeenCalled()
})

it('returns only the public projection for issue and revoke', async () => {
  const result = await adminGiftsHandler(request({ action: 'issue', recipient, gift }), context)
  expect(result).toMatchObject({ status: 200, jsonBody: { gift: view } })
  expect(issueGift).toHaveBeenCalledWith(getConfig(), '12345', gift, expect.any(Number))
  expect(await adminGiftsHandler(request({ action: 'revoke', recipient, key }), context))
    .toMatchObject({ status: 200, jsonBody: { gift: view } })
  expect(revokeGift).toHaveBeenCalledWith(getConfig(), '12345', key, expect.any(Number))
})

it('passes the bound numeric recipient and cursor to history', async () => {
  vi.mocked(listGiftHistory).mockResolvedValue({ items: [view] } as unknown as Awaited<ReturnType<typeof listGiftHistory>>)
  const result = await adminGiftsHandler(request({ action: 'history',
    recipient: { mode: 'id', value: '12345', token: recipient.token }, cursor }), context)
  expect(result).toMatchObject({ status: 200, jsonBody: { items: [view] } })
  expect(listGiftHistory).toHaveBeenCalledWith(getConfig(), '12345', expect.any(Number), cursor)
  expect(resolveChallengeRecipient).not.toHaveBeenCalled()
})

it('propagates domain errors and reports unexpected failures', async () => {
  vi.mocked(issueGift).mockRejectedValueOnce(new HttpError(409, 'Gift conflict.'))
  expect(await adminGiftsHandler(request({ action: 'issue', recipient, gift }), context))
    .toMatchObject({ status: 409, jsonBody: { error: 'Gift conflict.' } })
  vi.mocked(listGiftHistory).mockRejectedValueOnce(new Error('storage unavailable'))
  expect(await adminGiftsHandler(request({ action: 'history', recipient }), context))
    .toMatchObject({ status: 503, jsonBody: { error: 'Gift service unavailable.' } })
})

it('honors cloud availability, preflight and method restrictions', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'false')
  expect(await adminGiftsHandler(request({}, 'OPTIONS'), context)).toMatchObject({ status: 204 })
  expect(await adminGiftsHandler(request({}, 'GET'), context)).toMatchObject({ status: 405 })
  expect(await adminGiftsHandler(request({ action: 'history', recipient }), context)).toMatchObject({ status: 503 })
  expect(resolveChallengeRecipient).not.toHaveBeenCalled()
})

it('authorizes v2 Shop actions and passes only the token-bound recipient', async () => {
  const shopGift = { key, rewardKind: 'shop-cosmetic', shopKey: { car: 'green', item: 'smoke' } }
  const issue = request({ action: 'issue', recipient, gift: shopGift }, 'POST', ADMIN_ORIGIN, 'v=2')
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'Forbidden'))
  expect(await adminGiftsHandler(issue, context)).toMatchObject({ status: 403 })
  expect(issueGift).not.toHaveBeenCalled()
  expect(await adminGiftsHandler(issue, context)).toMatchObject({ status: 200 })
  expect(issueGift).toHaveBeenCalledWith(getConfig(), '12345', shopGift, expect.any(Number), 2)
  expect(publicGift).toHaveBeenCalledWith(issued, expect.any(Number), 2)
  expect(await adminGiftsHandler(request({ action: 'revoke', recipient, key }, 'POST', ADMIN_ORIGIN, 'v=2'), context))
    .toMatchObject({ status: 200 })
  expect(revokeGift).toHaveBeenCalledWith(getConfig(), '12345', key, expect.any(Number), 2)
  vi.mocked(listGiftHistory).mockResolvedValue({ items: [] })
  expect(await adminGiftsHandler(request({ action: 'history', recipient, cursor }, 'POST', ADMIN_ORIGIN, 'v=2'), context))
    .toMatchObject({ status: 200 })
  expect(listGiftHistory).toHaveBeenCalledWith(getConfig(), '12345', expect.any(Number), cursor, { version: 2 })
})
