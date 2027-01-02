export const STRIPE_PRICE_ID = /^price_[a-zA-Z0-9_]+$/
export const PLAY_PRODUCT_ID = /^[a-z0-9][a-z0-9._]*$/

// SKUs and rewards are permanent; Azure supplies each provider's immutable identifier.
const COIN_PACKS = [
  { id: 'coins-100', coins: 100 },
  { id: 'coins-550', coins: 550 },
  { id: 'coins-1200', coins: 1200 },
  { id: 'coins-3250', coins: 3250 },
] as const

function providerIds(env: Readonly<Record<string, string | undefined>>, prefix: string,
  pattern: RegExp, invalidSettings: string[]): ReadonlyMap<number, string> {
  const entries = COIN_PACKS.flatMap(({ coins }) => {
    const setting = `${prefix}${coins}`
    const id = env[setting]?.trim()
    if (!id) return []
    if (!pattern.test(id)) {
      invalidSettings.push(setting)
      return []
    }
    return [{ coins, setting, id }]
  })
  const valid = new Map<number, string>()
  for (const { coins, setting, id } of entries) {
    if (entries.some(entry => entry.setting !== setting && entry.id === id)) invalidSettings.push(setting)
    else valid.set(coins, id)
  }
  return valid
}

/** Invalid or ambiguous identifiers disable only the affected provider and packs. */
export function configuredCoinPacks(env: Readonly<Record<string, string | undefined>>) {
  const invalidSettings: string[] = []
  const stripe = providerIds(env, 'STRIPE_PRICE_COINS_', STRIPE_PRICE_ID, invalidSettings)
  const play = providerIds(env, 'GOOGLE_PLAY_PRODUCT_COINS_', PLAY_PRODUCT_ID, invalidSettings)
  const products = COIN_PACKS.flatMap(({ id, coins }) => {
    const stripePriceId = stripe.get(coins)
    const playProductId = play.get(coins)
    if (!stripePriceId && !playProductId) return []
    return [{ id, kind: 'coins' as const, coins,
      ...(stripePriceId ? { stripePriceId } : {}), ...(playProductId ? { playProductId } : {}) }]
  })
  return { products, invalidSettings }
}
