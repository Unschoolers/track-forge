import type { CloudAccountAccess } from './cloudAccountAccess'
import { CloudHttpError } from './cloudHttp'

type BillingProduct = { readonly id: string } & (
  | { readonly kind: 'coins' }
  | { readonly kind: 'premium'; readonly seasonId: string }
)

type OfferDetails = (Extract<BillingProduct, { kind: 'coins' }> & { readonly coins: number }) |
  Extract<BillingProduct, { kind: 'premium' }>

export type BillingOffer = OfferDetails & { readonly price: string }
type ProviderIssue = 'pending' | 'review' | 'retrying' | 'finalizing'
type BillingIssueStatus = ProviderIssue | 'unconfirmed' | 'credited-refresh'
export type BillingIssue = { readonly status: BillingIssueStatus; readonly reference?: string }
export type BillingOutstanding = BillingProduct & BillingIssue & { readonly resumable?: boolean }
export type BillingResult = 'credited' | 'pending' | 'redirected' | 'cancelled' | BillingIssue

export interface BillingView {
  readonly offers: readonly BillingOffer[]
  readonly outstanding: readonly BillingOutstanding[]
  readonly refreshed?: boolean
  readonly refreshFailed?: boolean
  readonly newlyCredited?: readonly BillingProduct[]
  readonly storeUnavailable?: boolean
}

type BillingFailure = 'scope' | 'busy' | 'unavailable' | 'network'
export class BillingError extends Error {
  constructor(readonly kind: BillingFailure, message: string) { super(message) }
}

type PlayFailure = 'cancelled' | 'already_owned' | 'disconnected' | 'unavailable' | 'unknown'
export class PlayBillingError extends Error {
  constructor(readonly kind: PlayFailure) { super('Google Play purchase unavailable.') }
}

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
export interface PaymentPlatform {
  current(): PaymentProvider
  checkoutAttempts?: {
    read(owner: string, id: string): string | undefined
    write(owner: string, id: string, requestId: string): void
    clear(owner: string, id: string): void
  }
}

type BillingAccess = CloudAccountAccess & { readonly rehearsal?: () => string | undefined }
type AccountScope = { readonly owner: string; readonly epoch: number }
type CatalogOffer = OfferDetails & { readonly playProductId?: string }
type CatalogOutstanding = { readonly issue: BillingOutstanding; readonly resumeReference?: string }
type Catalog = { readonly offers: readonly CatalogOffer[]; readonly accountId?: string; readonly outstanding: readonly CatalogOutstanding[] }
type PlayTarget = { readonly productId: string; readonly accountId: string }
type OfferTarget = { readonly offer: BillingOffer; readonly scope: AccountScope; readonly play?: PlayTarget }
type PlayConfirmation = BillingIssue | { readonly status: 'credited' }
type PurchaseAttempt = { readonly id: string; readonly requestId: string }
type ResumeCheckout = { readonly scope: AccountScope; readonly reference: string }
type StripeProvider = Extract<PaymentProvider, { kind: 'stripe' }>
type PlayRecovery = { readonly confirmations: ReadonlyMap<string, PlayConfirmation>; readonly refreshed?: boolean; readonly unavailable?: boolean }
type PlayRecoveryContext = { readonly scope: AccountScope; readonly accountId: string; readonly catalog: Catalog }
type BillingSession = {
  readonly scope: AccountScope
  readonly attempts: Map<string, string>
  readonly unresolved: Map<string, BillingOutstanding>
  readonly refreshNeeded: Map<string, BillingOutstanding>
  readonly purchasedPremium: Set<string>
  readonly playCancellations: Map<string, PurchaseAttempt>
  catalogOutstanding: readonly BillingOutstanding[]
}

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

function isProviderIssue(status: unknown): status is ProviderIssue {
  return status === 'pending' || status === 'review' || status === 'retrying' || status === 'finalizing'
}

const REFERENCE_DIGITS = 12
function isReference(value: unknown): value is string {
  return typeof value === 'string' && /^(?:order:(?:stripe|play):|reservation:)[0-9a-f]{64}$/.test(value)
}

function shortReference(value: unknown): string | undefined {
  return isReference(value) ? value.slice(-REFERENCE_DIGITS).toUpperCase() : undefined
}

function stripeResumeReference(status: ProviderIssue, reference: unknown): string | undefined {
  return status === 'pending' && isReference(reference) && reference.startsWith('order:stripe:') ? reference : undefined
}

function decodeOutstanding(raw: unknown): CatalogOutstanding {
  if (!isRecord(raw) || !nonBlank(raw.id) || !isProviderIssue(raw.status)) throw new Error('Invalid purchase status.')
  const { id, kind, status, seasonId } = raw
  const reference = shortReference(raw.reference)
  const resumeReference = stripeResumeReference(status, raw.reference)
  const fields = { id, status, ...(reference ? { reference } : {}), ...(resumeReference ? { resumable: true } : {}) }
  const resume = resumeReference ? { resumeReference } : {}
  if (kind === 'coins') return { issue: { ...fields, kind }, ...resume }
  if (kind === 'premium' && nonBlank(seasonId)) return { issue: { ...fields, kind, seasonId }, ...resume }
  throw new Error('Invalid purchase status product.')
}

async function decodeCatalog(response: Response): Promise<Catalog> {
  const payload: unknown = await response.json()
  if (!isRecord(payload) || !Array.isArray(payload.offers)) throw new Error('Invalid purchase catalog.')
  const offers = payload.offers.map(decodeCatalogOffer)
  if (new Set(offers.map(offer => offer.id)).size !== offers.length) throw new Error('Duplicate purchase offer.')
  const { accountId } = payload
  const rawOutstanding: unknown = payload.outstanding ?? []
  if (!Array.isArray(rawOutstanding)) throw new Error('Invalid purchase status list.')
  const outstanding = rawOutstanding.map(decodeOutstanding)
  if (accountId === undefined) return { offers, outstanding }
  if (typeof accountId !== 'string' || !/^[0-9a-f]{64}$/.test(accountId)) throw new Error('Invalid Google Play account binding.')
  return { offers, accountId, outstanding }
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

async function decodePlayResult(response: Response): Promise<PlayConfirmation> {
  const payload: unknown = await response.json()
  if (!isRecord(payload)) throw new Error('Invalid purchase confirmation.')
  const { status } = payload
  if (status === 'credited') return { status }
  if (!isProviderIssue(status)) throw new Error('Invalid purchase confirmation.')
  const reference = shortReference(payload.reference)
  return { status, ...(reference ? { reference } : {}) }
}

async function decodeAcknowledgement(response: Response): Promise<void> {
  if (!isRecord(await response.json())) throw new Error('Invalid purchase acknowledgement.')
}

function openFailure(error: unknown): BillingError {
  if (error instanceof CloudHttpError && ['network', 'timeout', 'server', 'throttled'].includes(error.category)) {
    return new BillingError('network', 'Checkout could not connect.')
  }
  return new BillingError('unavailable', 'Checkout unavailable.')
}

function couldBeInProgress(error: unknown): boolean {
  return error instanceof CloudHttpError && error.category === 'conflict'
}

function isConfirmed(issue: PlayConfirmation): boolean {
  return issue.status === 'credited' || issue.status === 'finalizing'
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
  private readonly resumeTargets = new WeakMap<BillingOutstanding, ResumeCheckout>()
  private buying = false
  private recovered?: AccountScope
  private session?: BillingSession
  private playRecovery: { readonly scope: AccountScope; readonly result: Promise<PlayRecovery> } | undefined

  constructor(private readonly access: BillingAccess, private readonly refresh: () => Promise<unknown>,
    private readonly platform: PaymentPlatform) {}

  /** Retry unfinished Play deliveries once per sign-in, even when Premium is already owned. */
  async recover(): Promise<void> {
    const scope = this.accountScope()
    if (!scope || this.buying || (this.recovered && this.isCurrent(this.recovered))) return
    const provider = this.platform.current()
    if (provider.kind !== 'play') return
    const catalog = await this.loadCatalog(provider, scope)
    if (!catalog.accountId || this.buying) return
    const result = await this.recoverCurrentPlay(provider, { catalog, scope, accountId: catalog.accountId })
    this.checkScope(scope)
    this.recovered = scope
    if (result.refreshed === false || [...result.confirmations.values()].some(issue => issue.status === 'unconfirmed')) {
      throw new BillingError('network', 'Could not check all past purchases.')
    }
  }

  async offers(): Promise<readonly BillingOffer[]> {
    return (await this.view()).offers
  }

  async view(checking = false): Promise<BillingView> {
    const provider = this.platform.current()
    const scope = this.accountScope()
    if (provider.kind === 'unavailable' || !scope) return { offers: [], outstanding: [] }
    if (provider.kind === 'play' && !this.buying) await this.retryPlayCancellations(scope)
    const catalog = await this.loadCatalog(provider, scope)
    const recovered = await this.playCatalogRecovery(provider, catalog, scope)
    const latest = checking && recovered?.confirmations.size ? await this.loadCatalog(provider, scope) : catalog
    const refreshed = await this.refreshStatus(scope, recovered, checking)
    return this.storefront(provider, latest, this.currentSession(scope), { recovered, checking, refreshed })
  }

  async buy(offer: BillingOffer): Promise<BillingResult> {
    const target = this.targets.get(offer)
    if (!target) throw new BillingError('unavailable', 'Refresh the purchase offers and try again.')
    const { scope } = target
    const session = this.currentSession(scope)
    const blocked = this.outstanding(session).find(issue => issue.id === offer.id)
    if (blocked) return blocked
    if (session.playCancellations.has(offer.id)) return this.markUnresolved(target)
    if (session.purchasedPremium.has(offer.id)) return 'credited'
    if (this.buying || this.playRecovery) throw new BillingError('busy', 'A purchase is already in progress.')
    this.buying = true
    try {
      const provider = this.platform.current()
      if (provider.kind === 'play' && target.play) return await this.buyPlay(provider, { ...target, play: target.play })
      if (provider.kind === 'stripe' && !target.play) return await this.buyStripe(provider, target)
      throw new BillingError('unavailable', 'This purchase provider is unavailable.')
    } finally {
      this.buying = false
    }
  }

  async resume(issue: BillingOutstanding): Promise<BillingResult> {
    const target = this.resumeTargets.get(issue)
    if (!target) throw new BillingError('unavailable', 'Checkout is unavailable.')
    this.checkScope(target.scope)
    const provider = this.platform.current()
    if (provider.kind !== 'stripe') throw new BillingError('unavailable', 'Checkout is unavailable.')
    if (this.buying) throw new BillingError('busy', 'A purchase is already in progress.')
    this.buying = true
    try {
      const attempt = { id: issue.id, requestId: crypto.randomUUID(), reference: target.reference }
      return await this.openStripe(provider, target.scope, attempt)
    } finally {
      this.buying = false
    }
  }

  private async storefront(provider: PaymentProvider, catalog: Catalog, state: BillingSession,
    { recovered, checking, refreshed }: { recovered: PlayRecovery | undefined; checking: boolean; refreshed: boolean | undefined }
  ): Promise<BillingView> {
    const newlyCredited = this.updateOutstanding(state, catalog, recovered, checking)
    const outstanding = this.outstanding(state)
    const blocked = new Set(outstanding.map(issue => issue.id))
    const available = catalog.offers.filter(offer => !blocked.has(offer.id) && !state.purchasedPremium.has(offer.id))
    const offers = recovered?.unavailable ? undefined : await this.priceOffers(provider, catalog.accountId, available, state.scope)
    return { offers: offers ?? [], outstanding, newlyCredited, storeUnavailable: offers === undefined,
      ...(refreshed === undefined ? {} : { refreshed, refreshFailed: !refreshed }) }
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
    if (!this.isCurrent(scope)) throw new BillingError('scope', 'Purchase account changed.')
  }

  private currentSession(scope: AccountScope): BillingSession {
    this.checkScope(scope)
    const current = this.session
    if (current?.scope.owner === scope.owner && current.scope.epoch === scope.epoch) return current
    const session: BillingSession = {
      scope, attempts: new Map(), unresolved: new Map(), refreshNeeded: new Map(), purchasedPremium: new Set(),
      playCancellations: new Map(), catalogOutstanding: [],
    }
    this.session = session
    return session
  }

  private async loadCatalog(provider: PlayProvider | StripeProvider, scope: AccountScope): Promise<Catalog> {
    try {
      const result = await this.access.request(`billing/catalog?provider=${provider.kind}`, { method: 'GET' }, decodeCatalog)
      this.checkScope(scope)
      return result
    } catch (error) {
      this.checkScope(scope)
      throw openFailure(error)
    }
  }

  private async playCatalogRecovery(provider: PaymentProvider, catalog: Catalog, scope: AccountScope): Promise<PlayRecovery | undefined> {
    if (provider.kind !== 'play' || this.buying) return undefined
    if (!catalog.accountId) {
      if (catalog.offers.length) throw new Error('Missing Google Play account binding.')
      return undefined
    }
    try {
      return await this.recoverCurrentPlay(provider, { catalog, scope, accountId: catalog.accountId })
    } catch {
      this.checkScope(scope)
      return { confirmations: new Map(), unavailable: true }
    }
  }

  private async priceOffers(provider: PaymentProvider, accountId: string | undefined, available: readonly CatalogOffer[],
    scope: AccountScope): Promise<readonly BillingOffer[] | undefined> {
    try {
      return await this.availableOffers(provider, accountId, available, scope)
    } catch (error) {
      this.checkScope(scope)
      if (provider.kind !== 'play') throw error
      return undefined
    }
  }

  private async availableOffers(provider: PaymentProvider, accountId: string | undefined, available: readonly CatalogOffer[],
    scope: AccountScope): Promise<readonly BillingOffer[]> {
    if (provider.kind === 'stripe') return available.map(offer => this.rememberOffer(offer, 'Checkout', scope))
    if (provider.kind !== 'play' || !accountId || !available.length) return []
    const offerings = available.map(offer => {
      if (!offer.playProductId) throw new Error('Missing Google Play product ID.')
      return { offer, productId: offer.playProductId }
    })
    const products = await provider.listProducts(offerings.map(item => item.productId))
    this.checkScope(scope)
    const prices = new Map(products.map(product => [product.productId, product.price]))
    return offerings.flatMap(({ offer, productId }) => {
      const price = prices.get(productId)
      return price ? [this.rememberOffer(offer, price, scope, { productId, accountId })] : []
    })
  }

  private rememberOffer(details: OfferDetails, price: string, scope: AccountScope, play?: PlayTarget): BillingOffer {
    const offer = toOffer(details, price)
    this.targets.set(offer, { offer, scope, ...(play ? { play } : {}) })
    return offer
  }

  private async recoverCurrentPlay(provider: PlayProvider, context: PlayRecoveryContext): Promise<PlayRecovery> {
    const { scope } = context
    const pending = this.playRecovery
    if (pending?.scope.owner === scope.owner && pending.scope.epoch === scope.epoch) return pending.result
    const result = this.recoverPlay(provider, context)
    this.playRecovery = { scope, result }
    try {
      return await result
    } catch (error) {
      this.checkScope(scope)
      throw error
    } finally {
      if (this.playRecovery?.result === result) this.playRecovery = undefined
    }
  }

  private async recoverPlay(provider: PlayProvider, { scope, accountId, catalog }: PlayRecoveryContext): Promise<PlayRecovery> {
    const purchases = await provider.listPurchases()
    this.checkScope(scope)
    const coinProducts = new Set(catalog.offers.flatMap(offer => offer.kind === 'coins' && offer.playProductId ? [offer.playProductId] : []))
    const confirmations = new Map<string, PlayConfirmation>()
    let credited = false
    for (const purchase of purchases) {
      if (purchase.accountId !== accountId || (purchase.acknowledged && !coinProducts.has(purchase.productId))) continue
      const issue = await this.confirmPlay(purchase, scope)
      this.checkScope(scope)
      credited ||= isConfirmed(issue)
      const existing = confirmations.get(purchase.productId)
      if (!existing || existing.status === 'credited' || issue.status === 'review') confirmations.set(purchase.productId, issue)
    }
    return credited ? { confirmations, refreshed: await this.refreshAccount(scope) } : { confirmations }
  }

  private async refreshStatus(scope: AccountScope, recovery: PlayRecovery | undefined, checking: boolean) {
    const state = this.currentSession(scope)
    const refreshed = recovery?.refreshed ?? (checking ? await this.refreshAccount(scope) : undefined)
    if (refreshed) state.refreshNeeded.clear()
    return refreshed
  }

  private updateOutstanding(state: BillingSession, catalog: Catalog, recovered: PlayRecovery | undefined,
    checking: boolean): readonly BillingProduct[] {
    if (checking && !this.buying && !recovered?.unavailable) state.unresolved.clear()
    state.catalogOutstanding = catalog.outstanding.map(({ issue, resumeReference }) => {
      if (resumeReference) this.resumeTargets.set(issue, { scope: state.scope, reference: resumeReference })
      return issue
    })
    return catalog.offers.filter(offer => this.applyRecovery(state, offer, recovered))
  }

  private applyRecovery(state: BillingSession, offer: CatalogOffer, recovery: PlayRecovery | undefined): boolean {
    if (!recovery || !offer.playProductId) return false
    const issue = recovery.confirmations.get(offer.playProductId)
    if (!issue) return false
    if (issue.status === 'credited') state.unresolved.delete(offer.id)
    else state.unresolved.set(offer.id, { ...offer, ...issue })
    if (!isConfirmed(issue)) return false
    const alreadyCredited = state.purchasedPremium.has(offer.id)
    this.recordCredit(state, offer, recovery.refreshed)
    return !alreadyCredited
  }

  private async buyPlay(provider: PlayProvider, target: OfferTarget & { readonly play: PlayTarget }): Promise<BillingResult> {
    const { offer, play, scope } = target
    const attempt = offer.kind === 'premium' ? await this.reservePlay(target) : undefined
    if (attempt && 'status' in attempt) return attempt
    try {
      const purchase = await provider.purchase(play.productId, play.accountId)
      this.checkScope(scope)
      if (purchase.productId !== play.productId || purchase.accountId !== play.accountId) return this.markUnresolved(target)
      const issue = await this.confirmPlay(purchase, scope, attempt)
      return await this.finishPlay(target, issue)
    } catch (error) {
      this.checkScope(scope)
      return this.playFailure(target, attempt, error)
    }
  }

  private async reservePlay(target: OfferTarget): Promise<PurchaseAttempt | BillingIssue> {
    const attempt = this.attempt(target)
    try {
      await this.access.request('billing/reserve', post(attempt), decodeAcknowledgement)
      this.checkScope(target.scope)
      return attempt
    } catch (error) {
      this.checkScope(target.scope)
      if (couldBeInProgress(error)) {
        this.currentSession(target.scope).attempts.delete(attempt.id)
        return this.markUnresolved(target)
      }
      throw openFailure(error)
    }
  }

  private async playFailure(target: OfferTarget, attempt: PurchaseAttempt | undefined, error: unknown): Promise<BillingResult> {
    if (!(error instanceof PlayBillingError)) return this.markUnresolved(target)
    if (error.kind === 'cancelled') {
      if (attempt) await this.cancelPlay(target.scope, attempt)
      return 'cancelled'
    }
    if (error.kind === 'unavailable' && !attempt) throw new BillingError('unavailable', 'Google Play is unavailable.')
    return this.markUnresolved(target)
  }

  private async retryPlayCancellations(scope: AccountScope): Promise<void> {
    const state = this.currentSession(scope)
    for (const attempt of state.playCancellations.values()) {
      await this.cancelPlay(scope, attempt)
    }
  }

  private async cancelPlay(scope: AccountScope, attempt: PurchaseAttempt): Promise<void> {
    const state = this.currentSession(scope)
    try {
      await this.access.request('billing/cancel', post(attempt), decodeAcknowledgement)
      this.checkScope(scope)
      state.attempts.delete(attempt.id)
      state.playCancellations.delete(attempt.id)
      state.unresolved.delete(attempt.id)
    } catch {
      this.checkScope(scope)
      state.playCancellations.set(attempt.id, attempt)
    }
  }

  private async finishPlay(target: OfferTarget, issue: PlayConfirmation): Promise<BillingResult> {
    const { offer, scope } = target
    if (isConfirmed(issue)) {
      const refreshed = await this.refreshAccount(scope)
      const refreshIssue = this.recordCredit(this.currentSession(scope), offer, refreshed)
      if (refreshIssue) return refreshIssue
    }
    if (issue.status === 'credited') return 'credited'
    this.markUnresolved(target, issue)
    return issue.status === 'pending' ? 'pending' : issue
  }

  private async confirmPlay(purchase: PlayPurchase, scope: AccountScope, attempt?: PurchaseAttempt): Promise<PlayConfirmation> {
    this.checkScope(scope)
    try {
      const result = await this.access.request('billing/play', post({ token: purchase.purchaseToken, ...attempt }), decodePlayResult)
      this.checkScope(scope)
      return result
    } catch {
      this.checkScope(scope)
      return { status: purchase.state === 'pending' ? 'pending' : 'unconfirmed' }
    }
  }

  private async buyStripe(provider: StripeProvider, target: OfferTarget): Promise<BillingResult> {
    const attempts = this.platform.checkoutAttempts
    const { owner } = target.scope
    const attempt = this.attempt(target, attempts?.read(owner, target.offer.id))
    attempts?.write(owner, attempt.id, attempt.requestId)
    const result = await this.openStripe(provider, target.scope, attempt)
    this.clearCheckoutAttempt(target)
    if (result === 'redirected') this.markUnresolved(target, { status: 'pending' })
    else this.markUnresolved(target, result)
    return result
  }

  private async openStripe(provider: StripeProvider, scope: AccountScope,
    attempt: PurchaseAttempt & { readonly reference?: string }): Promise<'redirected' | BillingIssue> {
    try {
      const url = await this.access.request('billing/checkout', post(attempt), decodeCheckout)
      this.checkScope(scope)
      provider.redirect(url)
      return 'redirected'
    } catch (error) {
      this.checkScope(scope)
      if (couldBeInProgress(error)) return { status: 'unconfirmed' }
      if (!(error instanceof CloudHttpError)) throw error
      throw openFailure(error)
    }
  }

  private clearCheckoutAttempt({ scope, offer }: OfferTarget): void {
    this.currentSession(scope).attempts.delete(offer.id)
    this.platform.checkoutAttempts?.clear(scope.owner, offer.id)
  }

  private attempt(target: OfferTarget, stored?: string): PurchaseAttempt {
    const state = this.currentSession(target.scope)
    const { id } = target.offer
    const requestId = stored ?? state.attempts.get(id) ?? crypto.randomUUID()
    state.attempts.set(id, requestId)
    return { id, requestId }
  }

  private markUnresolved(target: OfferTarget, issue: BillingIssue = { status: 'unconfirmed' }): BillingIssue {
    this.currentSession(target.scope).unresolved.set(target.offer.id, { ...target.offer, ...issue })
    return issue
  }

  private outstanding(state: BillingSession): readonly BillingOutstanding[] {
    const serverProducts = new Set(state.catalogOutstanding.map(issue => issue.id))
    return [
      ...state.refreshNeeded.values(),
      ...state.catalogOutstanding,
      ...[...state.unresolved.values()].filter(issue => !serverProducts.has(issue.id) && !state.refreshNeeded.has(issue.id)),
    ]
  }

  private recordCredit(state: BillingSession, offer: OfferDetails, refreshed: boolean | undefined): BillingIssue | undefined {
    if (offer.kind === 'premium') state.purchasedPremium.add(offer.id)
    if (refreshed !== false) return undefined
    const issue = { status: 'credited-refresh' } as const
    state.refreshNeeded.set(offer.id, { ...offer, ...issue })
    return issue
  }

  private async refreshAccount(scope: AccountScope): Promise<boolean> {
    this.checkScope(scope)
    try {
      await this.refresh()
    } catch {
      this.checkScope(scope)
      return false
    }
    this.checkScope(scope)
    return true
  }
}
