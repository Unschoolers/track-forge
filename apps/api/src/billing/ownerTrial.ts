/** Reserved SKU for Stripe sandbox purchases in the owner's production inventory. */
export const OWNER_TEST_PRODUCT_ID = 'owner-test-coins-100'

const OWNER_TEST_COINS = 100
const PRICE_ID = /^price_[a-zA-Z0-9_]+$/

/** Never recycle this SKU or change its grant after accepting purchases. */
export function ownerTrialProduct() {
  const price = process.env.STRIPE_OWNER_TEST_PRICE_ID?.trim()
  if (process.env.TRACKFORGE_BILLING_MODE !== 'owner-test' || !price || !PRICE_ID.test(price)) return []
  return [{
    id: OWNER_TEST_PRODUCT_ID, kind: 'coins' as const, coins: OWNER_TEST_COINS, stripePriceId: price,
    playProductId: 'owner_stripe_test_coins_100',
  }]
}
