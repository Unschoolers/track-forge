import { afterEach, expect, it, vi } from 'vitest'
import type { OperationInput } from '@azure/cosmos'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { DEFAULT_SHOP_CONFIG, type ShopConfig, type ShopConfigAudit } from '../../../../src/domain/progression/shopOffers.js'
import { ADMIN_ORIGIN, authorizeModerator } from '../../src/admin/adminIdentity.js'
import { publishShopConfig, readCheckoutConfig, readShopConfig } from '../../src/admin/shopConfig.js'
import { adminShopConfigHandler } from '../../src/admin/shopConfigRoutes.js'
import { HttpError } from '../../src/http/http.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'

const config = { cosmosEndpoint: 'https://test.example/', databaseId: 'test', googleClientId: 'test' }
const actor = '1234'
const context = { error: vi.fn() } as unknown as InvocationContext
const body = { expectedRevision: DEFAULT_SHOP_CONFIG.revision, rate: 6, listings: DEFAULT_SHOP_CONFIG.listings }
const request = (method: string, value: unknown = body, origin = ADMIN_ORIGIN) => ({
  method, headers: new Headers({ origin }), text: async () => JSON.stringify(value),
}) as unknown as HttpRequest

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/admin/adminIdentity.js', () => ({
  ADMIN_ORIGIN: 'https://unschoolers.github.io',
  authorizeModerator: vi.fn(),
  configuredAdminOwner: vi.fn(() => ({ subject: '1234' })),
}))
vi.mock('../../src/infrastructure/config.js', () => ({
  getConfig: vi.fn(() => ({ cosmosEndpoint: 'https://test.example/', databaseId: 'test', googleClientId: 'test' })),
}))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))

function database(existing?: ShopConfig) {
  let row: { id: string; userId: string; config: ShopConfig; _etag: string } | undefined = existing
    ? { id: 'published', userId: 'admin-shop-config-v1', config: existing, _etag: String(existing.revision) } : undefined
  const entries: ShopConfigAudit[] = []
  const batch = vi.fn(async (operations: OperationInput[], _partition: string) => {
    const [setConfig, audit] = operations
    if (!setConfig || !audit || audit.operationType !== 'Create') throw new Error('Unexpected write.')
    if (setConfig.operationType === 'Create' && row) return { result: [{ statusCode: 409 }, { statusCode: 424 }] }
    if (setConfig.operationType === 'Replace' && setConfig.ifMatch !== row?._etag)
      return { result: [{ statusCode: 412 }, { statusCode: 424 }] }
    if (setConfig.operationType !== 'Create' && setConfig.operationType !== 'Replace') throw new Error('Unexpected config operation.')
    const next = setConfig.resourceBody as unknown as NonNullable<typeof row>
    row = { ...next, _etag: String(next.config.revision) }
    entries.unshift((audit.resourceBody as unknown as { entry: ShopConfigAudit }).entry)
    return { result: [{ statusCode: 200 }, { statusCode: 201 }] }
  })
  const container = {
    read: vi.fn(async () => ({ resource: { id: 'inbox' } })),
    item: vi.fn(() => ({ read: async () => ({ resource: row }) })),
    items: {
      batch,
      query: vi.fn(() => ({ fetchAll: async () => ({ resources: entries.map(entry => ({ entry })) }) })),
    },
  }
  vi.mocked(cosmosContainer).mockReturnValue(container as unknown as ReturnType<typeof cosmosContainer>)
  return { entries, batch }
}

afterEach(() => vi.clearAllMocks())

it('observes a completed publish before authorizing spend on a different instance', async () => {
  const newer = { ...DEFAULT_SHOP_CONFIG, rate: 7, revision: DEFAULT_SHOP_CONFIG.revision + 1 }
  const batch = vi.fn(async () => ({
    result: [{ statusCode: 201 }, { statusCode: 204 }], headers: { 'x-ms-session-token': 'after-publish' },
  }))
  const container = {
    items: { batch },
    item: (id: string, userId: string) => ({
      read: async (options?: { sessionToken?: string }) => ({
        resource: { id, userId, _etag: 'cfg', config: options?.sessionToken === 'after-publish' ? newer : DEFAULT_SHOP_CONFIG },
      }),
    }),
  }
  vi.mocked(cosmosContainer).mockReturnValue(container as unknown as ReturnType<typeof cosmosContainer>)
  expect(await readShopConfig(config)).toEqual(DEFAULT_SHOP_CONFIG)
  expect(batch).not.toHaveBeenCalled()
  expect(await readCheckoutConfig(config)).toEqual(newer)
  expect(batch).toHaveBeenCalledWith([
    expect.objectContaining({ operationType: 'Create', resourceBody: expect.objectContaining({ userId: 'admin-shop-config-v1' }) }),
    expect.objectContaining({ operationType: 'Delete' }),
  ], 'admin-shop-config-v1')
  batch.mockRejectedValueOnce(new Error('Session unavailable'))
  await expect(readCheckoutConfig(config)).rejects.toThrow('Session unavailable')
})

it('guards live config and draft writes with the approved origin and owner identity', async () => {
  const { batch } = database()
  expect(await adminShopConfigHandler(request('GET', {}, 'https://untrusted.example'), context)).toMatchObject({ status: 403 })
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'Owner required.'))
  expect(await adminShopConfigHandler(request('GET'), context)).toMatchObject({ status: 403 })
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'Owner required.'))
  expect(await adminShopConfigHandler(request('POST'), context)).toMatchObject({ status: 403 })
  expect(cosmosContainer).not.toHaveBeenCalled()
  expect(batch).not.toHaveBeenCalled()
})

it('atomically publishes a rate and price change with its actor and history', async () => {
  const { batch } = database()
  const listings = body.listings.map(listing => listing.car === 'blue' && listing.item === 'metallic'
    ? { ...listing, price: 220, published: false } : listing)
  const next = { revision: body.expectedRevision + 1, rate: 6, listings }
  const result = await adminShopConfigHandler(request('POST', { ...body, listings }), context)
  expect(result).toMatchObject({ status: 200, jsonBody: { config: next, history: [{ previous: DEFAULT_SHOP_CONFIG, config: next, actor }] } })
  expect(await readShopConfig(config)).toEqual(next)
  expect(await adminShopConfigHandler(request('GET'), context)).toMatchObject({ status: 200, jsonBody: result.jsonBody })
  expect(batch).toHaveBeenCalledOnce()
})

it('rejects unavailable catalog items and preview timestamps before any mutation', async () => {
  const { batch } = database()
  const listings = body.listings.map(listing => listing.car === 'blue' ? { ...listing, item: 'boost-trail' } : listing)
  expect(await adminShopConfigHandler(request('POST', { ...body, listings }), context)).toMatchObject({ status: 400 })
  expect(await adminShopConfigHandler(request('POST', { ...body, previewAt: 42 }), context)).toMatchObject({ status: 400 })
  expect(batch).not.toHaveBeenCalled()
})

it('allows one writer per revision and maintains a conditional replacement', async () => {
  const { batch, entries } = database()
  const race = await Promise.allSettled([
    publishShopConfig(config, body, actor, 100),
    publishShopConfig(config, { ...body, rate: 7 }, actor, 101),
  ])
  expect(race.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect(race.filter(result => result.status === 'rejected')).toEqual([expect.objectContaining({ reason: expect.objectContaining({ status: 409 }) })])
  expect(entries).toHaveLength(1)
  await expect(publishShopConfig(config, body, actor, 102)).rejects.toMatchObject({ status: 409 })
  await publishShopConfig(config, { ...body, expectedRevision: body.expectedRevision + 1 }, actor, 103)
  expect(batch).toHaveBeenLastCalledWith([expect.objectContaining({ operationType: 'Replace', ifMatch: String(body.expectedRevision + 1) }),
    expect.objectContaining({ operationType: 'Create' })], expect.any(String))
  expect(entries).toHaveLength(2)
})

it('extends existing eight-item Studio terms without reopening unpublished offers or advancing their revision', async () => {
  const previous: ShopConfig = { revision: 7, rate: 6, listings: DEFAULT_SHOP_CONFIG.listings
    .filter(({ item }) => item === 'metallic' || item === 'neon')
    .map(listing => listing.car === 'red' && listing.item === 'metallic'
      ? { ...listing, published: false, price: 175, window: { startsAt: 100, endsAt: 300 } } : listing) }
  const { batch } = database(previous)
  const current = await readShopConfig(config)
  expect(current.revision).toBe(7)
  expect(current.rate).toBe(6)
  expect(current.listings).toHaveLength(28)
  expect(current.listings).toEqual(expect.arrayContaining(previous.listings))
  expect(current.listings.filter(({ item }) => item === 'chrome').map(({ published, price }) => [published, price]))
    .toEqual(Array.from({ length: 4 }, () => [false, 200]))
  expect(current.listings.filter(({ item }) => item === 'lightTrails').map(({ published, price }) => [published, price]))
    .toEqual(Array.from({ length: 4 }, () => [true, 200]))
  expect(batch).not.toHaveBeenCalled()
  await expect(publishShopConfig(config, { expectedRevision: 7, rate: 6, listings: previous.listings }, actor, 500))
    .rejects.toMatchObject({ status: 400 })
  await expect(publishShopConfig(config, { expectedRevision: 7, rate: 6, listings: current.listings }, actor, 500))
    .resolves.toMatchObject({ config: { revision: 8, listings: current.listings } })
})

it('launches Light trails on existing complete Studio catalogs without changing their other terms', async () => {
  const previous: ShopConfig = { revision: 9, rate: 7, listings: DEFAULT_SHOP_CONFIG.listings
    .filter(({ item }) => item !== 'lightTrails')
    .map(listing => listing.car === 'red' && listing.item === 'smoke'
      ? { ...listing, published: false, price: 125, featured: true, window: { startsAt: 100, endsAt: 300 },
        discount: { price: 70, startsAt: 120, endsAt: 180 } } : listing) }
  expect(previous.listings).toHaveLength(24)
  const { batch } = database(previous)
  const current = await readShopConfig(config)
  expect(current.revision).toBe(previous.revision)
  expect(current.rate).toBe(previous.rate)
  expect(current.listings.filter(({ item }) => item !== 'lightTrails')).toEqual(previous.listings)
  expect(current.listings.filter(({ item }) => item === 'lightTrails')).toEqual(
    DEFAULT_SHOP_CONFIG.listings.filter(({ item }) => item === 'lightTrails'))
  expect(batch).not.toHaveBeenCalled()
  const incomplete = { ...previous, listings: DEFAULT_SHOP_CONFIG.listings.slice(0, 24) }
  database(incomplete)
  await expect(readShopConfig(config)).rejects.toThrow('Invalid published shop configuration.')
})
