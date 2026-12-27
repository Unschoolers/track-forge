import { type BillingClient, BillingError, type BillingIssue, type BillingOffer,
  type BillingOutstanding, type BillingResult, type BillingView } from '@/application/progression/billingClient'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import '@/styles/billing.css'

type Billing = Pick<BillingClient, 'offers' | 'buy'> & Partial<Pick<BillingClient, 'view' | 'resume'>>
export interface BillingPanel {
  readonly client: Billing
  readonly updated: () => void
}

export function billingPanel(cloud: CloudProgressPort | undefined, updated: () => void, premium = false): BillingPanel | undefined {
  const account = cloud?.snapshot()
  if (!cloud?.billing || !account?.billingAvailable || account.accountKind !== 'registered' || account.rehearsal || !account.progress)
    return undefined
  if (premium && !account.premiumAvailable) return undefined
  return { client: cloud.billing, updated }
}

function label(offer: BillingOffer): string {
  const product = offer.kind === 'coins' ? `${offer.coins.toLocaleString()} coins` : 'Unlock Premium'
  return `${product} · ${offer.price}`
}

function issueMessage(issue: BillingIssue): string {
  switch (issue.status) {
    case 'pending': return 'Payment pending.'
    case 'review': return issue.reference
      ? `Your purchase needs review. Contact support with reference ${issue.reference}.`
      : 'Your purchase needs review. Contact support for help.'
    case 'retrying': return 'Purchase confirmation is taking longer than expected.'
    case 'finalizing': return 'Purchase credited. The store is finishing the transaction.'
    case 'credited-refresh': return 'Purchase credited. Refresh to see the update.'
    case 'unconfirmed': return 'Purchase unconfirmed. Check its status.'
  }
}

function readFailure(error: unknown): string {
  if (!(error instanceof BillingError)) return 'Purchases unavailable. Try again.'
  switch (error.kind) {
    case 'scope': return 'Your purchase account changed.'
    case 'busy': return 'Another purchase is in progress.'
    case 'network': return 'Could not connect to checkout. Try again.'
    case 'unavailable': return 'Checkout unavailable. Try again.'
  }
}

function makeStatus() {
  const status = element('div', 'billing-status')
  status.setAttribute('role', 'status')
  status.setAttribute('aria-atomic', 'true')
  function show(messages: readonly string[]) {
    status.replaceChildren(...messages.map(message => element('p', '', message)))
  }
  return { status, show }
}

class BillingOffers {
  readonly group = createUiSurface('section', 'billing-offers', 'dense')
  private readonly offerRow = element('div', 'billing-actions')
  private readonly messages = makeStatus()
  private readonly resumeRow = element('div', 'billing-actions')
  private readonly checkAction = createMenuAction('Check status', 'billing-check', () => { void this.load(true) })
  private offers: readonly BillingOffer[] = []
  private outstanding: readonly BillingOutstanding[] = []
  private busy = false

  constructor(private readonly panel: BillingPanel, private readonly seasonId?: string) {
    this.group.setAttribute('aria-label', seasonId ? 'Season Premium' : 'Buy coins')
    this.group.hidden = this.checkAction.hidden = true
    this.group.append(this.offerRow, this.messages.status, this.resumeRow, this.checkAction)
    void this.load(false)
  }

  private matching(product: Pick<BillingOffer, 'kind'> & { readonly seasonId?: string }): boolean {
    return product.kind === 'coins' ? !this.seasonId : product.seasonId === this.seasonId
  }

  private async load(checking: boolean): Promise<void> {
    if (this.busy || (checking && !this.group.isConnected)) return
    this.setBusy(true)
    if (checking) this.messages.show(['Checking purchase status…'])
    try {
      await this.readView(checking)
    } catch (error) {
      this.render(readFailure(error), true)
    } finally {
      this.setBusy(false)
    }
  }

  private async readView(checking: boolean): Promise<void> {
    const { client } = this.panel
    const view = client.view ? await client.view(checking) : { offers: await client.offers(), outstanding: [] }
    this.showView(view, checking)
  }

  private showView(view: BillingView, checking: boolean): void {
    this.offers = view.offers.filter(offer => this.matching(offer))
    this.outstanding = view.outstanding.filter(issue => !this.seasonId || this.matching(issue))
    const message = view.storeUnavailable ? 'Could not connect to Google Play. Try again.'
      : view.refreshFailed ? 'Could not refresh purchase status. Try again.'
        : checking && !this.outstanding.length ? 'Purchase status updated.' : undefined
    this.render(message, !!(view.refreshFailed || view.storeUnavailable))
    const matchedCredit = view.newlyCredited?.some(product => this.matching(product))
    if (view.refreshed && this.group.isConnected && (checking || matchedCredit)) this.panel.updated()
  }

  private async buy(offer: BillingOffer): Promise<void> {
    if (this.busy || !this.group.isConnected) return
    this.setBusy(true)
    this.messages.show(['Opening checkout…'])
    try {
      const result = await this.panel.client.buy(offer)
      this.showResult(offer, result)
    } catch (error) {
      this.render(readFailure(error))
    } finally {
      this.setBusy(false)
    }
  }

  private showResult(offer: BillingOffer, result: BillingResult): void {
    if (result === 'cancelled') {
      this.render()
      return
    }
    if (result === 'credited') {
      this.render(this.seasonId ? 'Premium unlocked.' : 'Coins added.')
      if (this.group.isConnected) this.panel.updated()
      return
    }
    const issue: BillingIssue = typeof result === 'string' ? { status: 'pending' } : result
    this.outstanding = [{ ...offer, ...issue }, ...this.outstanding.filter(item => item.id !== offer.id)]
    this.render()
    if (issue.status === 'finalizing' && this.group.isConnected) this.panel.updated()
  }

  private async resume(issue: BillingOutstanding): Promise<void> {
    const { client } = this.panel
    if (this.busy || !this.group.isConnected || !client.resume) return
    this.setBusy(true)
    this.messages.show(['Opening checkout…'])
    try {
      const result = await client.resume(issue)
      if (result === 'redirected') this.render()
      else await this.readView(true)
    } catch (error) {
      this.render(readFailure(error), true)
    } finally {
      this.setBusy(false)
    }
  }

  private resumeButtons(): readonly HTMLButtonElement[] {
    if (!this.panel.client.resume) return []
    const orders = this.outstanding.filter(issue => issue.resumable)
    return orders.map(issue => {
      const name = !this.seasonId && issue.kind === 'premium' ? 'Resume Premium checkout' : 'Resume checkout'
      const label = orders.length > 1 && issue.reference ? `${name} · ${issue.reference}` : name
      return createMenuAction(label, 'billing-resume', () => { void this.resume(issue) })
    })
  }

  private render(message?: string, retry = false): void {
    const blocked = new Set(this.outstanding.map(issue => issue.id))
    const offers = this.offers.filter(offer => !blocked.has(offer.id))
    this.offerRow.replaceChildren(...offers.map(offer => createMenuAction(label(offer), 'billing-buy',
      () => { void this.buy(offer) }, 'primary')))
    const messages = this.outstanding.map(issue => {
      const text = issueMessage(issue)
      return !this.seasonId && issue.kind === 'premium' ? `Season Premium · ${text}` : text
    })
    if (message) messages.push(message)
    this.messages.show(messages)
    this.resumeRow.replaceChildren(...this.resumeButtons())
    this.checkAction.hidden = !retry && !this.outstanding.length
    this.checkAction.textContent = this.checkLabel()
    this.group.hidden = !offers.length && !messages.length
    this.setBusy(this.busy)
  }

  private checkLabel(): string {
    if (this.outstanding.some(issue => issue.status === 'credited-refresh')) return 'Refresh inventory'
    return this.outstanding.length ? 'Check status' : 'Try again'
  }

  private setBusy(busy: boolean): void {
    this.busy = busy
    for (const button of this.group.querySelectorAll('button')) button.disabled = busy
  }
}

export function createBillingOffers(panel: BillingPanel, seasonId?: string): HTMLElement {
  return new BillingOffers(panel, seasonId).group
}
