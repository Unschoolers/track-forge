export const STRIPE_PRICE_ID = /^price_[a-zA-Z0-9_]+$/

// The SKU and reward are permanent. Azure only supplies the provider price ID.
const COIN_PACKS = [
  { id: 'coins-100', coins: 100, setting: 'STRIPE_PRICE_COINS_100' },
  { id: 'coins-550', coins: 550, setting: 'STRIPE_PRICE_COINS_550' },
  { id: 'coins-1200', coins: 1200, setting: 'STRIPE_PRICE_COINS_1200' },
  { id: 'coins-3250', coins: 3250, setting: 'STRIPE_PRICE_COINS_3250' },
] as const

/** Invalid or ambiguous settings hide only the affected packs, never the whole game API. */
export function configuredCoinPacks(env: Readonly<Record<string, string | undefined>>) {
  const invalidSettings: string[] = []
  const entries = COIN_PACKS.flatMap(({ id, coins, setting }) => {
    const stripePriceId = env[setting]?.trim()
    if (!stripePriceId) return []
    if (!STRIPE_PRICE_ID.test(stripePriceId)) {
      invalidSettings.push(setting)
      return []
    }
    return [{ setting, product: { id, kind: 'coins' as const, coins, stripePriceId } }]
  })
  const products = entries.flatMap(({ setting, product }) => {
    if (entries.some(entry => entry.setting !== setting && entry.product.stripePriceId === product.stripePriceId)) {
      invalidSettings.push(setting)
      return []
    }
    return [product]
  })
  return { products, invalidSettings }
}
