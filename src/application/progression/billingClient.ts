import type { CloudAccountAccess } from './cloudAccountAccess'

type OfferDetails = { readonly id: string } & (
  | { readonly kind: 'coins'; readonly coins: number }
  | { readonly kind: 'premium'; readonly seasonId: string }
)

export type BillingOffer = OfferDetails & { readonly price: string }

export interface PlayProduct {
  readonly productId: string
  readonly price: string
}

export interface PlayPurchase {
  readonly productId: string
  readonly purchaseToken: string
  readonly state: 'purchased' | 'pending'
  readonly acknowledged: boolean
  readonly accountId?: string
}

type PlayProvider = {
  readonly kind: 'play'
  listProducts(productIds: readonly string[]): Promise<readonly PlayProduct[]>
  purchase(productId: string, accountId: string): Promise<PlayPurchase>
  listPurchases(): Promise<readonly PlayPurchase[]>
}

export type PaymentProvider = PlayProvider | { readonly kind: 'stripe'; redirect(url: string): void } | { readonly kind: 'unavailable' }
export interface PaymentPlatform { current(): PaymentProvider }

type BillingAccess = CloudAccountAccess & { readonly rehearsal?: () => string | undefined }
type AccountScope = { readonly owner: string; readonly epoch: number }
type CatalogOffer = OfferDetails & { readonly playProductId?: string }
type Catalog = { readonly offers: readonly CatalogOffer[]; readonly accountId?: string }
type PlayTarget = { readonly productId: string; readonly accountId: string }
type OfferTarget = { readonly id: string; readonly scope: AccountScope; readonly play?: PlayTarget }
type PlayPurchaseResult = 'pending' | 'credited'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonBlank(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function decodeCatalogOffer(raw: unknown): CatalogOffer {
  if (!isRecord(raw) || !nonBlank(raw.id)) throw new Error('Invalid purchase offer.')
  const { id, kind, coins, seasonId, playProductId } = raw
  const product = nonBlank(playProductId) ? { playProductId } : {}
  if (kind === 'coins' && typeof coins === 'number' && Number.isSafeInteger(coins) && coins > 0) {
    return { id, kind, coins, ...product }
  }
  if (kind === 'premium' && nonBlank(seasonId)) return { id, kind, seasonId, ...product }
  throw new Error('Invalid purchase offer.')
}

async function decodeCatalog(response: Response): Promise<Catalog> {
  const payload: unknown = await response.json()
  if (!isRecord(payload) || !Array.isArray(payload.offers)) throw new Error('Invalid purchase catalog.')
  const offers = payload.offers.map(decodeCatalogOffer)
  if (new Set(offers.map(offer => offer.id)).size !== offers.length) throw new Error('Duplicate purchase offer.')
  const { accountId } = payload
  if (accountId === undefined) return { offers }
  if (typeof accountId !== 'string' || !/^[0-9a-f]{64}$/.test(accountId)) throw new Error('Invalid Google Play account binding.')
  return { offers, accountId }
}

async function decodeCheckout(response: Response): Promise<string> {
  const payload: unknown = await response.json()
  if (!isRecord(payload) || !nonBlank(payload.url)) throw new Error('Invalid checkout address.')
  let url: URL
  try { url = new URL(payload.url) } catch { throw new Error('Invalid checkout address.') }
  if (url.protocol !== 'https:' || url.origin !== 'https://checkout.stripe.com' || url.username || url.password) {
    throw new Error('Invalid checkout address.')
  }
  return url.href
}

async function decodePlayResult(response: Response): Promise<PlayPurchaseResult> {
  const payload: unknown = await response.json()
  if (isRecord(payload) && (payload.status === 'pending' || payload.status === 'credited')) return payload.status
  throw new Error('Invalid purchase confirmation.')
}

function post(body: object): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
}

function toOffer(details: OfferDetails, price: string): BillingOffer {
  const { id, kind } = details
  return kind === 'coins' ? { id, kind, coins: details.coins, price } : { id, kind, seasonId: details.seasonId, price }
}

export class BillingClient {
  private readonly targets = new WeakMap<BillingOffer, OfferTarget>()
  private buying = false
  private recovered?: AccountScope
  private playRecovery: { readonly scope: AccountScope; readonly result: Promise<ReadonlySet<string>> } | undefined

  constructor(private readonly access: BillingAccess, private readonly refresh: () => Promise<unknown>,
    private readonly platform: PaymentPlatform) {}

  /** Retry unfinished Play deliveries once per sign-in, even when Premium is already owned. */
  async recover(): Promise<void> {
    const scope = this.accountScope()
    if (!scope || this.buying || (this.recovered && this.isCurrent(this.recovered))) return
    const provider = this.platform.current()
    if (provider.kind !== 'play') return
    const catalog = await this.access.request('billing/catalog?provider=play', { method: 'GET' }, decodeCatalog)
    this.checkScope(scope)
    if (!catalog.accountId || this.buying) return
    await this.recoverCurrentPlay(provider, catalog, scope, catalog.accountId)
    this.checkScope(scope)
    this.recovered = scope
  }

  async offers(): Promise<readonly BillingOffer[]> {
    const provider = this.platform.current()
    const scope = this.accountScope()
    if (provider.kind === 'unavailable' || !scope) return []
    const catalog = await this.access.request(`billing/catalog?provider=${provider.kind}`, { method: 'GET' }, decodeCatalog)
    this.checkScope(scope)
    if (provider.kind === 'play') return this.playOffers(provider, catalog, scope)
    return catalog.offers.map(offer => this.rememberOffer(offer, 'Checkout', scope))
  }

  async buy(offer: BillingOffer): Promise<PlayPurchaseResult | 'redirected'> {
    const target = this.targets.get(offer)
    if (!target) throw new Error('Refresh the purchase offers and try again.')
    this.checkScope(target.scope)
    if (this.buying) throw new Error('A purchase is already in progress.')
    this.buying = true
    try {
      const provider = this.platform.current()
      if (provider.kind === 'play' && target.play) return await this.buyPlay(provider, target.play, target.scope)
      if (provider.kind === 'stripe' && !target.play) return await this.buyStripe(provider, target)
      throw new Error('This purchase provider is unavailable.')
    } finally {
      this.buying = false
    }
  }

  private accountScope(): AccountScope | undefined {
    if (this.access.rehearsal?.()) return undefined
    const owner = this.access.owner()
    if (!owner) return undefined
    return { owner, epoch: this.access.epoch() }
  }

  private isCurrent(scope: AccountScope): boolean {
    const current = this.accountScope()
    return current?.owner === scope.owner && current.epoch === scope.epoch
  }

  private checkScope(scope: AccountScope): void {
    if (!this.isCurrent(scope)) throw new Error('Purchase account changed.')
  }

  private rememberOffer(details: OfferDetails, price: string, scope: AccountScope, play?: PlayTarget): BillingOffer {
    const offer = toOffer(details, price)
    this.targets.set(offer, { id: details.id, scope, ...(play ? { play } : {}) })
    return offer
  }

  private async playOffers(provider: PlayProvider, catalog: Catalog, scope: AccountScope): Promise<readonly BillingOffer[]> {
    const { accountId } = catalog
    if (!accountId) {
      if (catalog.offers.length) throw new Error('Missing Google Play account binding.')
      return []
    }
    const credited = this.buying ? new Set<string>() : await this.recoverCurrentPlay(provider, catalog, scope, accountId)
    const available = catalog.offers.flatMap(offer => {
      const { playProductId } = offer
      if (!playProductId) throw new Error('Missing Google Play product ID.')
      return offer.kind === 'premium' && credited.has(playProductId) ? [] : [{ offer, playProductId }]
    })
    this.checkScope(scope)
    if (!available.length) return []
    const products = await provider.listProducts(available.map(item => item.playProductId))
    this.checkScope(scope)
    const prices = new Map(products.map(product => [product.productId, product.price]))
    return available.flatMap(({ offer, playProductId }) => {
      const price = prices.get(playProductId)
      return price ? [this.rememberOffer(offer, price, scope, { productId: playProductId, accountId })] : []
    })
  }

  private async recoverCurrentPlay(provider: PlayProvider, catalog: Catalog, scope: AccountScope, accountId: string): Promise<ReadonlySet<string>> {
    const pending = this.playRecovery
    if (pending?.scope.owner === scope.owner && pending.scope.epoch === scope.epoch) return pending.result
    const result = this.recoverPlay(provider, catalog, { scope, accountId })
    this.playRecovery = { scope, result }
    try {
      return await result
    } finally {
      if (this.playRecovery?.result === result) this.playRecovery = undefined
    }
  }

  private async recoverPlay(provider: PlayProvider, catalog: Catalog, { scope, accountId }: {
    readonly scope: AccountScope; readonly accountId: string
  }): Promise<ReadonlySet<string>> {
    const purchases = await provider.listPurchases()
    this.checkScope(scope)
    const coinProducts = new Set(catalog.offers.flatMap(offer => offer.kind === 'coins' && offer.playProductId ? [offer.playProductId] : []))
    const credited = new Set<string>()
    try {
      for (const purchase of purchases) {
        if (purchase.state !== 'purchased' || purchase.accountId !== accountId) continue
        // Coin packs stay in the catalog after credit and still need consumption if Play lists them.
        if (purchase.acknowledged && !coinProducts.has(purchase.productId)) continue
        if (await this.verifyPlay(purchase.purchaseToken, scope) === 'credited') credited.add(purchase.productId)
      }
    } finally {
      if (credited.size && this.isCurrent(scope)) await this.refreshAccount(scope)
    }
    return credited
  }

  private async buyPlay(provider: PlayProvider, target: PlayTarget, scope: AccountScope): Promise<PlayPurchaseResult> {
    const purchase = await provider.purchase(target.productId, target.accountId)
    this.checkScope(scope)
    if (purchase.productId !== target.productId || purchase.accountId !== target.accountId) {
      throw new Error('Google Play returned a different purchase.')
    }
    if (purchase.state === 'pending') return 'pending'
    const status = await this.verifyPlay(purchase.purchaseToken, scope)
    if (status === 'credited') await this.refreshAccount(scope)
    return status
  }

  private async buyStripe(provider: Extract<PaymentProvider, { kind: 'stripe' }>, target: OfferTarget): Promise<'redirected'> {
    const url = await this.access.request('billing/checkout', post({ id: target.id, requestId: crypto.randomUUID() }), decodeCheckout)
    this.checkScope(target.scope)
    provider.redirect(url)
    return 'redirected'
  }

  private async verifyPlay(token: string, scope: AccountScope): Promise<PlayPurchaseResult> {
    this.checkScope(scope)
    const result = await this.access.request('billing/play', post({ token }), decodePlayResult)
    this.checkScope(scope)
    return result
  }

  private async refreshAccount(scope: AccountScope): Promise<void> {
    this.checkScope(scope)
    try { await this.refresh() } catch (error) {
      this.checkScope(scope)
      throw new Error('Purchase credited. Refresh your inventory in Profile.', { cause: error })
    }
    this.checkScope(scope)
  }
}
