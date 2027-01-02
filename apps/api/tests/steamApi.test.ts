import { afterEach, expect, it, vi } from 'vitest'
import { decodeSteamTransaction, InvalidSteamPayment, SteamApi, type SteamOrderBinding } from '../src/billing/steamApi.js'

const config = { appId: 123456, publisherKey: 'fixture-key', sandbox: true }
const order: SteamOrderBinding = {
  orderId: '9007199254740993', steamId: '76561198000000000', itemId: 100,
  amount: 199, currency: 'CAD', description: '100 Wheeligans coins',
}
const transaction = {
  orderid: order.orderId, steamid: order.steamId, transid: '9007199254740994', status: 'Succeeded',
  currency: 'CAD', time: '2026-12-31T00:00:00Z',
  items: [{ itemid: 100, qty: 1, amount: 180, vat: 19, itemstatus: 'Succeeded' }],
}
const ok = (params: unknown) => Response.json({ response: { result: 'OK', params } })

afterEach(() => vi.unstubAllGlobals())

it('authenticates the native ticket with the distinct billing identity and never puts the key in the URL', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ response: { params: { result: 'OK', steamid: order.steamId } } }))
  vi.stubGlobal('fetch', fetcher)
  await expect(new SteamApi(config).authenticate('aabbcc')).resolves.toBe(order.steamId)
  const request = new Request(...(fetcher.mock.calls[0] ?? []))
  const url = new URL(request.url)
  expect(url.pathname).toBe('/ISteamUserAuth/AuthenticateUserTicket/v1/')
  expect(url.searchParams.get('identity')).toBe('wheeligans-billing')
  expect(url.searchParams.get('appid')).toBe(String(config.appId))
  expect(url.searchParams.get('ticket')).toBe('aabbcc')
  expect(url.searchParams.has('key')).toBe(false)
  expect(request.headers.get('x-webapi-key')).toBe(config.publisherKey)
})

it('creates one fixed item in the sandbox Steam client flow, preserving 64-bit IDs as strings', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(ok(transaction))
  vi.stubGlobal('fetch', fetcher)
  await expect(new SteamApi(config).initialize(order)).resolves.toBe(transaction.transid)
  const request = new Request(...(fetcher.mock.calls[0] ?? []))
  expect(new URL(request.url).pathname).toBe('/ISteamMicroTxnSandbox/InitTxn/v3/')
  expect(Object.fromEntries(await request.formData())).toEqual({
    appid: String(config.appId), orderid: order.orderId, steamid: order.steamId, itemcount: '1',
    language: 'en', currency: 'CAD', usersession: 'client', 'itemid[0]': '100',
    'qty[0]': '1', 'amount[0]': '199', 'description[0]': order.description,
  })
})

it.each([
  { steamid: '112' }, { orderid: '113' }, { currency: 'USD' },
  { items: [{ ...transaction.items[0], amount: 181 }] },
  { items: [{ ...transaction.items[0], qty: 2 }] },
  { items: [{ ...transaction.items[0], itemstatus: 'Refunded' }] },
  { items: [] }, { transid: 9007199254740994 }, { status: 'Unknown' },
])('fails closed for an altered or invalid transaction: %j', override => {
  expect(() => decodeSteamTransaction({ ...transaction, ...override }, order)).toThrow(InvalidSteamPayment)
})

it.each([['Init', 'pending'], ['Approved', 'approved'], ['Succeeded', 'paid'], ['Failed', 'cancelled'],
  ['Refunded', 'reversed'], ['PartialRefund', 'reversed'], ['Chargedback', 'reversed'],
  ['RefundedSuspectedFraud', 'reversed'], ['RefundedFriendlyFraud', 'reversed']])('keeps %s as %s', (status, expected) => {
  expect(decodeSteamTransaction({ ...transaction, status }, order).status).toBe(expected)
})

it('queries before and after finalization and never finalizes orders that have not been approved', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(ok({ ...transaction, status: 'Init' }))
    .mockResolvedValueOnce(ok({ ...transaction, status: 'Approved' })).mockResolvedValueOnce(ok(transaction))
    .mockResolvedValueOnce(ok(transaction))
  vi.stubGlobal('fetch', fetcher)
  const api = new SteamApi(config)
  await expect(api.finalizeAuthorized(order)).resolves.toMatchObject({ status: 'pending' })
  await expect(api.finalizeAuthorized(order)).resolves.toMatchObject({ status: 'paid' })
  expect(fetcher.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
    '/ISteamMicroTxnSandbox/QueryTxn/v3/', '/ISteamMicroTxnSandbox/QueryTxn/v3/',
    '/ISteamMicroTxnSandbox/FinalizeTxn/v2/', '/ISteamMicroTxnSandbox/QueryTxn/v3/',
  ])
})

it('uses the live namespace only for the explicitly live configuration', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(ok(transaction))
  vi.stubGlobal('fetch', fetcher)
  await expect(new SteamApi({ ...config, sandbox: false }).query(order)).resolves.toMatchObject({ status: 'paid' })
  expect(new URL(String(fetcher.mock.calls[0]?.[0])).pathname).toBe('/ISteamMicroTxn/QueryTxn/v3/')
})
