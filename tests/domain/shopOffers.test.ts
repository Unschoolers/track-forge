import { describe, expect, it } from 'vitest'
import { decodeShopConfig, DEFAULT_SHOP_CONFIG, nextShopTransition, publicShopConfig, resolveOffer, type ShopConfig } from '@/domain/progression/shopOffers'

const key = { car: 'blue', item: 'metallic' } as const
const listing = {
  ...key, price: 200, published: true, featured: true,
  window: { startsAt: 100, endsAt: 500 },
  discount: { price: 150, startsAt: 200, endsAt: 300 },
}
const config: ShopConfig = { ...DEFAULT_SHOP_CONFIG, listings: [listing] }

describe('scheduled shop offers', () => {
  it('opens inclusively and closes exclusively, at base price outside the discount', () => {
    expect(resolveOffer(config, key, 99)).toBeNull()
    expect(resolveOffer(config, key, 100)).toMatchObject({ price: 200, availableUntil: 500, featured: true, nextTransitionAt: 200 })
    expect(resolveOffer(config, key, 200)).toMatchObject({ price: 150, basePrice: 200, salePrice: 150, nextTransitionAt: 300 })
    expect(resolveOffer(config, key, 300)).toMatchObject({ price: 200, nextTransitionAt: 500 })
    expect(resolveOffer(config, key, 500)).toBeNull()
  })

  it('keeps hidden listings and future discounts private while announcing the global next transition', () => {
    expect(publicShopConfig(config, 99)).toMatchObject({ listings: [], nextTransitionAt: 100 })
    const beforeSale = publicShopConfig(config, 100)
    expect(beforeSale.listings[0]).not.toHaveProperty('discount')
    expect(nextShopTransition(beforeSale, 100)).toBe(200)
    expect(publicShopConfig(config, 200).listings[0]).toHaveProperty('discount.price', 150)
    expect(publicShopConfig(config, 300).listings[0]).not.toHaveProperty('discount')
    const unpublished = { ...config, listings: [{ ...listing, published: false }] }
    expect(resolveOffer(unpublished, key, 200)).toBeNull()
    expect(nextShopTransition(unpublished, 200)).toBeUndefined()
  })

  it.each([
    { window: { startsAt: 100, endsAt: 100 } },
    { discount: { ...listing.discount, price: 200 } },
    { discount: { ...listing.discount, price: 201 } },
    { discount: { ...listing.discount, price: 149.5 } },
    { item: 'boost-trail' },
  ])('rejects an invalid listing %j', fields => {
    expect(decodeShopConfig({ ...config, listings: [{ ...listing, ...fields }] })).toBeUndefined()
  })
})

it('publishes 28 distinct factory listings with Light trails and 4,800 total coins', () => {
  const listings = publicShopConfig(DEFAULT_SHOP_CONFIG, 100).listings
  expect(listings).toHaveLength(28)
  expect(listings.reduce((sum, listing) => sum + listing.price, 0)).toBe(4_800)
  expect(listings.filter(listing => listing.car === 'blue').map(({ item, price }) => [item, price])).toEqual([
    ['metallic', 200], ['chrome', 200], ['pearlescent', 300], ['neon', 100], ['streaks', 100], ['smoke', 100], ['lightTrails', 200],
  ])
})
