import type { BillingClient, BillingOffer } from '@/application/progression/billingClient'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import '@/styles/billing.css'

type Billing = Pick<BillingClient, 'offers' | 'buy'>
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

export function createBillingOffers(panel: BillingPanel, seasonId?: string): HTMLElement {
  const group = createUiSurface('section', 'billing-offers', 'dense')
  group.setAttribute('aria-label', seasonId ? 'Season Premium' : 'Buy coins')
  const status = element('p', 'billing-status')
  status.setAttribute('role', 'status')
  group.hidden = true
  async function buy(offer: BillingOffer) {
    if (group.inert || !group.isConnected) return
    group.inert = true
    status.textContent = 'Opening checkout…'
    try {
      const result = await panel.client.buy(offer)
      if (result === 'redirected') return
      if (result === 'pending') status.textContent = 'Payment pending. Reopen to check your purchase.'
      else {
        status.textContent = seasonId ? 'Premium unlocked.' : 'Coins added.'
        panel.updated()
      }
    } catch {
      status.textContent = 'Purchase unconfirmed. Check your inventory before trying again.'
    } finally {
      group.inert = false
    }
  }
  function show(offers: readonly BillingOffer[]) {
    const matching = offers.filter(offer => offer.kind === 'coins' ? !seasonId : offer.seasonId === seasonId)
    if (!matching.length) return
    const buttons = matching.map(offer => createMenuAction(label(offer), 'billing-buy', () => { void buy(offer) }, 'primary'))
    group.replaceChildren(...buttons, status)
    group.hidden = false
  }
  void panel.client.offers().then(show).catch(() => {
    status.textContent = 'Purchases unavailable. Reopen to try again.'
    group.replaceChildren(status)
    group.hidden = false
  })
  return group
}
