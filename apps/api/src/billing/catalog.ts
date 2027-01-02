import { isSeasonId, winterSeason, type SeasonDefinition } from '../../../../src/domain/progression/seasonDefinition.js'
import type { PlayerProgress } from '../progression/progress.js'
import { configuredCoinPacks, PLAY_PRODUCT_ID, STRIPE_PRICE_ID } from './stripeCoinPacks.js'

export type Product = {
  readonly id: string
  readonly stripePriceId?: string
  readonly playProductId?: string
} & ({ readonly kind: 'coins'; readonly coins: number } | { readonly kind: 'premium'; readonly seasonId: string })

function validateProductIds(product: Product) {
  if (!/^[a-z0-9._-]+$/.test(product.id) || (!product.stripePriceId && !product.playProductId) ||
    (product.stripePriceId !== undefined && !STRIPE_PRICE_ID.test(product.stripePriceId)) ||
    (product.playProductId !== undefined && !PLAY_PRODUCT_ID.test(product.playProductId))) throw new Error('Invalid billing product.')
}

/** Identifiers and grants are immutable. Retain historical entries for delayed delivery. */
export function checkedCatalog(products: readonly Product[]): readonly Product[] {
  for (const field of ['id', 'stripePriceId', 'playProductId'] as const) {
    const identifiers = products.map(product => product[field]).filter(id => id !== undefined)
    if (new Set(identifiers).size !== identifiers.length) throw new Error('Duplicate billing product.')
  }
  const seasons = new Set<string>()
  for (const product of products) {
    validateProductIds(product)
    if (product.kind === 'coins') {
      if (!Number.isSafeInteger(product.coins) || product.coins <= 0) throw new Error('Invalid coin pack.')
    } else {
      if (!isSeasonId(product.seasonId) || product.seasonId === winterSeason.id || seasons.has(product.seasonId))
        throw new Error('Invalid premium season.')
      seasons.add(product.seasonId)
    }
  }
  return products
}

const configured = configuredCoinPacks(process.env)
if (configured.invalidSettings.length) process.emitWarning(`Invalid billing coin pack settings: ${configured.invalidSettings.join(', ')}`)
export const products = checkedCatalog(configured.products)

export function paidSeason(id: string, catalog = products): boolean {
  return catalog.some(product => product.kind === 'premium' && product.seasonId === id)
}

/** Keep the published lane for previews. The stored season controls grants and spin requests. */
export function playerSeason(season: SeasonDefinition, owner: boolean, catalog = products): SeasonDefinition {
  if (!season.advanced || owner || !paidSeason(season.id, catalog)) return season
  return { ...season, advanced: false }
}

export function availableProducts(progress: PlayerProgress, season: SeasonDefinition | undefined, owner: boolean, catalog = products) {
  return catalog.filter(product => product.kind === 'coins' || (!owner && season?.advanced &&
    product.seasonId === season.id && !progress.seasonPasses?.some(pass => pass.season.id === season.id && pass.season.advanced)))
}
