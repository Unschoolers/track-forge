import { afterEach, expect, it, vi } from 'vitest'
import { BillingClient, type PaymentProvider, type PlayPurchase } from '../../src/application/progression/billingClient'
import type { CloudAccountRequest } from '../../src/application/progression/cloudAccountAccess'
import { paymentPlatform } from '../../src/infrastructure/billing/paymentPlatform'

const { getPlatform, isNativePlatform, isPluginAvailable, androidRelease, nativeBilling } = vi.hoisted(() => ({
  getPlatform: vi.fn<() => string>(),
  isNativePlatform: vi.fn<() => boolean>(),
  isPluginAvailable: vi.fn<() => boolean>(),
  androidRelease: vi.fn<() => { channel: string } | undefined>(),
  nativeBilling: { listProducts: vi.fn(), listPurchases: vi.fn(), purchase: vi.fn() },
}))

vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform, isNativePlatform, isPluginAvailable },
  registerPlugin: () => nativeBilling,
}))
vi.mock('../../src/infrastructure/updates/androidRelease', () => ({ androidRelease }))

const accountId = 'a'.repeat(64)
const coins = { id: 'small', kind: 'coins', coins: 250, playProductId: 'coins_small' }
const premium = { id: 'premium', kind: 'premium', seasonId: 'season-one', playProductId: 'season_premium' }
const checkoutUrl = 'https://checkout.stripe.com/c/pay/cs_test_123'

function playPurchase(overrides: Partial<PlayPurchase> = {}): PlayPurchase {
  return { productId: coins.playProductId, purchaseToken: 'coin-token', state: 'purchased', acknowledged: false,
    accountId, ...overrides }
}

function playProvider() {
  return {
    kind: 'play' as const,
    listProducts: vi.fn<Extract<PaymentProvider, { kind: 'play' }>['listProducts']>()
      .mockResolvedValue([{ productId: coins.playProductId, price: '€1.99' }]),
    listPurchases: vi.fn<() => Promise<readonly PlayPurchase[]>>().mockResolvedValue([]),
    purchase: vi.fn<(productId: string, accountId: string) => Promise<PlayPurchase>>().mockResolvedValue(playPurchase()),
  }
}

function setup(provider: PaymentProvider, catalog: unknown = { offers: [coins], accountId }) {
  const scope = { owner: 'player', epoch: 1, rehearsal: false }
  const requests: { path: string; init: RequestInit }[] = []
  const respond = vi.fn<(path: string) => Response | Promise<Response>>(path => {
    if (path.startsWith('billing/catalog')) return Response.json(catalog)
    if (path === 'billing/checkout') return Response.json({ url: checkoutUrl })
    if (path === 'billing/play') return Response.json({ status: 'credited' })
    throw new Error(`Unexpected request ${path}`)
  })
  const request: CloudAccountRequest = async (path, init, decode) => {
    requests.push({ path, init })
    const owner = scope.owner
    return decode(await respond(path), owner)
  }
  const refresh = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  const client = new BillingClient({ request, owner: () => scope.owner, epoch: () => scope.epoch,
    rehearsal: () => scope.rehearsal ? 'test-rehearsal' : undefined }, refresh, { current: () => provider })
  return { client, requests, refresh, scope, respond }
}

async function firstOffer(client: BillingClient) {
  const offer = (await client.offers())[0]
  if (!offer) throw new Error('Expected a purchase offer.')
  return offer
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it('opens trusted web checkout with the server offer ID and a unique request ID', async () => {
  const redirect = vi.fn<(url: string) => void>()
  const { client, requests, refresh } = setup({ kind: 'stripe', redirect }, { offers: [coins, premium] })

  const offers = await client.offers()
  expect(offers).toEqual([{ id: coins.id, kind: 'coins', coins: coins.coins, price: 'Checkout' },
    { id: premium.id, kind: 'premium', seasonId: premium.seasonId, price: 'Checkout' }])
  const offer = offers.find(item => item.id === premium.id)
  if (!offer) throw new Error('Expected the premium offer.')
  await expect(client.buy(offer)).resolves.toBe('redirected')

  expect(requests.map(call => call.path)).toEqual(['billing/catalog?provider=stripe', 'billing/checkout'])
  expect(requests[1]?.init).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'application/json' } })
  expect(JSON.parse(String(requests[1]?.init.body))).toEqual({ id: premium.id,
    requestId: expect.stringMatching(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/) })
  expect(redirect).toHaveBeenCalledExactlyOnceWith(checkoutUrl)
  expect(refresh).not.toHaveBeenCalled()
})

it.each(['http://checkout.stripe.com/pay', 'https://checkout.stripe.com.evil.test/pay',
  'https://player@checkout.stripe.com/pay', 'https://checkout.stripe.com:8080/pay',
  'blob:https://checkout.stripe.com/abc'])('rejects unsafe checkout URL %s', async url => {
  const redirect = vi.fn<(url: string) => void>()
  const { client, respond } = setup({ kind: 'stripe', redirect })
  const offer = await firstOffer(client)
  respond.mockResolvedValueOnce(Response.json({ url }))

  await expect(client.buy(offer)).rejects.toThrow('Invalid checkout address.')
  expect(redirect).not.toHaveBeenCalled()
})

it('prices Play offers from the native store and verifies before refreshing the inventory', async () => {
  const play = playProvider()
  const { client, requests, refresh } = setup(play, { offers: [coins, premium], accountId })
  const offer = await firstOffer(client)
  expect(offer).toEqual({ id: coins.id, kind: 'coins', coins: coins.coins, price: '€1.99' })
  expect(play.listProducts).toHaveBeenCalledExactlyOnceWith([coins.playProductId, premium.playProductId])

  await expect(client.buy(offer)).resolves.toBe('credited')

  expect(play.purchase).toHaveBeenCalledExactlyOnceWith(coins.playProductId, accountId)
  expect(requests.map(call => call.path)).toEqual(['billing/catalog?provider=play', 'billing/play'])
  expect(JSON.parse(String(requests[1]?.init.body))).toEqual({ token: 'coin-token' })
  expect(refresh).toHaveBeenCalledTimes(1)
})

it('preserves a pending Play purchase for a later recovery', async () => {
  const play = playProvider()
  play.purchase.mockResolvedValueOnce(playPurchase({ state: 'pending' }))
  const { client, requests, refresh } = setup(play)
  const offer = await firstOffer(client)

  await expect(client.buy(offer)).resolves.toBe('pending')

  expect(requests.map(call => call.path)).toEqual(['billing/catalog?provider=play'])
  expect(refresh).not.toHaveBeenCalled()
})

it('recovers completed purchases for the current account and skips acknowledged premium', async () => {
  const play = playProvider()
  play.listPurchases.mockResolvedValueOnce([
    playPurchase({ acknowledged: true }),
    playPurchase({ productId: premium.playProductId, purchaseToken: 'season-token' }),
    playPurchase({ productId: 'owned_premium', purchaseToken: 'acknowledged-premium', acknowledged: true }),
    playPurchase({ purchaseToken: 'different-account', accountId: 'b'.repeat(64) }),
    playPurchase({ purchaseToken: 'pending-token', state: 'pending' }),
  ])
  const { client, requests, refresh } = setup(play, { offers: [coins, premium], accountId })

  await expect(client.offers()).resolves.toEqual([{ id: coins.id, kind: 'coins', coins: coins.coins, price: '€1.99' }])

  expect(requests.filter(call => call.path === 'billing/play').map(call => JSON.parse(String(call.init.body)))).toEqual([
    { token: 'coin-token' }, { token: 'season-token' },
  ])
  expect(play.listProducts).toHaveBeenCalledExactlyOnceWith([coins.playProductId])
  expect(refresh).toHaveBeenCalledTimes(1)
})

it('keeps disabled Play billing off the native bridge', async () => {
  const play = playProvider()
  const { client } = setup(play, { offers: [] })

  await expect(client.offers()).resolves.toEqual([])

  expect(play.listProducts).not.toHaveBeenCalled()
  expect(play.listPurchases).not.toHaveBeenCalled()
})

it('shares recovery between concurrent offer reads for the same account', async () => {
  const play = playProvider()
  play.listPurchases.mockResolvedValue([playPurchase()])
  const { client, requests, refresh } = setup(play)

  await Promise.all([client.offers(), client.offers()])

  expect(play.listPurchases).toHaveBeenCalledTimes(1)
  expect(requests.filter(call => call.path === 'billing/play')).toHaveLength(1)
  expect(refresh).toHaveBeenCalledTimes(1)
})

it('keeps Play recovery available when the enabled catalog has no offers', async () => {
  const play = playProvider()
  play.listPurchases.mockResolvedValueOnce([playPurchase({ productId: premium.playProductId })])
  const { client, requests, refresh } = setup(play, { offers: [], accountId })

  await expect(client.offers()).resolves.toEqual([])

  expect(requests.map(call => call.path)).toEqual(['billing/catalog?provider=play', 'billing/play'])
  expect(play.listProducts).not.toHaveBeenCalled()
  expect(refresh).toHaveBeenCalledTimes(1)
})

it('blocks both catalog and stale offers while rehearsing', async () => {
  const redirect = vi.fn<(url: string) => void>()
  const { client, requests, scope } = setup({ kind: 'stripe', redirect })
  const offer = await firstOffer(client)
  scope.rehearsal = true

  await expect(client.offers()).resolves.toEqual([])
  await expect(client.buy(offer)).rejects.toThrow('Purchase account changed.')
  expect(requests.map(call => call.path)).toEqual(['billing/catalog?provider=stripe'])
  expect(redirect).not.toHaveBeenCalled()
})

it('uses the cloud account eligibility decision for registered players linked from guests', async () => {
  const { client, scope } = setup({ kind: 'stripe', redirect: vi.fn() })
  scope.owner = 'guest_linked_player'

  await expect(client.offers()).resolves.toHaveLength(1)
})

it('leaves a native purchase recoverable when the account epoch changes while the Play sheet is open', async () => {
  const play = playProvider()
  const { client, requests, refresh, scope } = setup(play)
  const offer = await firstOffer(client)
  play.purchase.mockImplementationOnce(async () => {
    scope.epoch++
    return playPurchase()
  })

  await expect(client.buy(offer)).rejects.toThrow('Purchase account changed.')

  expect(requests.map(call => call.path)).toEqual(['billing/catalog?provider=play'])
  expect(refresh).not.toHaveBeenCalled()
})

it('resolves Play only for native Android Play releases with the installed plugin', async () => {
  getPlatform.mockReturnValue('android')
  isNativePlatform.mockReturnValue(true)
  isPluginAvailable.mockReturnValue(true)
  const platform = paymentPlatform()
  expect(platform.current().kind).toBe('unavailable')
  androidRelease.mockReturnValue({ channel: 'production' })
  expect(platform.current().kind).toBe('unavailable')
  androidRelease.mockReturnValue({ channel: 'play' })
  const provider = platform.current()
  if (provider.kind !== 'play') throw new Error('Expected Google Play provider.')
  nativeBilling.purchase.mockResolvedValueOnce({ purchase: playPurchase() })
  await expect(provider.purchase(coins.playProductId, accountId)).resolves.toEqual(playPurchase())
  expect(nativeBilling.purchase).toHaveBeenCalledExactlyOnceWith({ productId: coins.playProductId, accountId })
  isPluginAvailable.mockReturnValue(false)
  expect(platform.current().kind).toBe('unavailable')
})

it('resolves Stripe only on true web and excludes the Tauri desktop shell', () => {
  getPlatform.mockReturnValue('web')
  isNativePlatform.mockReturnValue(false)
  vi.stubGlobal('window', { location: { protocol: 'https:' } })
  const platform = paymentPlatform()
  expect(platform.current().kind).toBe('stripe')
  vi.stubGlobal('window', { __TAURI_INTERNALS__: {}, location: { protocol: 'http:' } })
  expect(platform.current().kind).toBe('unavailable')
})

it('retries unacknowledged Premium after sign-in even when the pass is already owned', async () => {
  const provider = playProvider()
  provider.listPurchases.mockResolvedValue([playPurchase({ productId: premium.playProductId, purchaseToken: 'premium-token' })])
  const { client, refresh, scope, requests } = setup(provider, { offers: [], accountId })
  await client.recover()
  await client.recover()
  expect(requests.map(request => request.path)).toEqual(['billing/catalog?provider=play', 'billing/play'])
  expect(refresh).toHaveBeenCalledOnce()
  expect(provider.listProducts).not.toHaveBeenCalled()
  scope.epoch++
  provider.listPurchases.mockResolvedValue([])
  await client.recover()
  expect(provider.listPurchases).toHaveBeenCalledTimes(2)
})

it('skips background recovery in a browser', async () => {
  const { client, requests } = setup({ kind: 'stripe', redirect: vi.fn() })
  await client.recover()
  expect(requests).toEqual([])
})
