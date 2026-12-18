import type { GiftClaimResult } from '@/application/progression/cloudProgressWire'
import { seasonalAvatarReveal } from '@/domain/progression/rewardReveal'
import { createRewardReveal } from '@/ui/components/racerReveal'
import { outfitCar } from '@/domain/progression/outfits'
import { racerArtwork } from '@/presentation/racerArtwork'
import { createRaceReaction } from '@/ui/components/raceReaction'
import { createSprayCanIcon } from '@/ui/components/sprayCanIcon'
import type { GiftHistoryPage, GiftView } from '@/domain/progression/giftWire'
import { PAINT_COLORS, PAINT_IDS, type PaintReward } from '@/domain/progression/carPaint'
import { VEHICLE_SKINS } from '@/domain/progression/vehicleSkins'
import { CAREER_REACTIONS } from '@/domain/progression/careerReactions'
import { createPaintRewardReveal } from '@/ui/components/paintRewardReveal'
import { button, createUiSurface, element } from '@/ui/dom'

export interface TypedGiftAccess {
  list(cursor: string | undefined, signal: AbortSignal): Promise<GiftHistoryPage>
  claim(key: string, signal: AbortSignal): Promise<GiftClaimResult>
}

function giftTitle(gift: GiftView): string {
  switch (gift.rewardKind) {
    case 'vehicle-skin': return VEHICLE_SKINS[gift.skinId].label
    case 'reaction': return CAREER_REACTIONS[gift.reactionId].label
    case 'avatar':
    case 'racer-card': return `${gift.reward.label} · ${gift.reward.rarity}`
    case 'paint-can': return `${gift.quantity} × ${PAINT_COLORS[gift.color].label}`
    case 'random-spray-can': return `${gift.quantity} spray cans`
  }
}

function giftArtwork(gift: GiftView): HTMLElement | SVGSVGElement | undefined {
  if (gift.rewardKind === 'avatar' || gift.rewardKind === 'racer-card') {
    const car = outfitCar(gift.rewardId)
    if (!car) return
    const image = element('img', 'inbox-gift-artwork')
    image.src = racerArtwork(car, gift.reward.rarity)
    image.alt = gift.reward.label
    image.width = 96
    image.loading = 'lazy'
    return image
  }
  if (gift.rewardKind === 'reaction') return createRaceReaction(gift.reactionId)
  if (gift.rewardKind === 'paint-can') return createSprayCanIcon(gift.color)
}

function paintRewards(gift: GiftView): PaintReward[] {
  if (gift.status !== 'claimed') return []
  if (gift.rewardKind === 'paint-can') return [{ color: gift.color, count: gift.quantity }]
  if (gift.rewardKind !== 'random-spray-can') return []
  return PAINT_IDS.flatMap(color => {
    const count = gift.selection?.[color] ?? 0
    return count > 0 ? [{ color, count }] : []
  })
}

function giftRow(gift: GiftView, claim: (gifts: GiftView[]) => Promise<void>): HTMLElement {
  const row = createUiSurface('article', 'inbox-row', 'dense')
  row.append(element('h3', 'inbox-title', giftTitle(gift)), element('p', 'inbox-description', gift.message ?? 'A gift from Track Forge'),
    element('p', 'inbox-date', gift.status))
  const artwork = giftArtwork(gift)
  if (artwork) row.prepend(artwork)
  if (gift.status === 'issued') row.append(button('Claim gift', `inbox-typed-claim-${gift.key}`, () => { void claim([gift]) }, 'button button-primary'))
  return row
}

function renderGiftReceipts(reveal: HTMLElement, receipts: GiftView[], dismiss: () => void): void {
  const outfits = receipts.filter(gift => gift.status === 'claimed' &&
    (gift.rewardKind === 'avatar' || gift.rewardKind === 'racer-card'))
  const rewards = receipts.flatMap(paintRewards)
  const summary = element('p', 'inbox-description', receipts.map(gift => `${giftTitle(gift)} · ${gift.status}`).join(' / '))
  let index = 0
  function next(): void {
    reveal.replaceChildren()
    const gift = outfits[index++]
    if (gift && (gift.rewardKind === 'avatar' || gift.rewardKind === 'racer-card')) {
      reveal.append(createRewardReveal(seasonalAvatarReveal(gift.reward, false), next, undefined, true))
      return
    }
    for (const receipt of receipts) {
      if (receipt.rewardKind === 'avatar' || receipt.rewardKind === 'racer-card') continue
      const artwork = giftArtwork(receipt)
      if (artwork) reveal.append(artwork)
    }
    reveal.append(summary, rewards.length ? createPaintRewardReveal(rewards, dismiss) : button('Continue', 'inbox-typed-continue', dismiss))
  }
  next()
}

async function collectGiftReceipts(
  gifts: GiftView[], access: TypedGiftAccess, signal: AbortSignal, alive: () => boolean,
  callbacks: { received: (result: GiftClaimResult) => void; finish: (receipts: GiftView[], complete: boolean) => void },
): Promise<void> {
  const receipts: GiftView[] = []
  let complete = false
  try {
    for (const gift of gifts) {
      if (!alive()) return
      const result = await access.claim(gift.key, signal)
      if (!alive()) return
      receipts.push(result.gift)
      callbacks.received(result)
    }
    complete = true
  } finally { callbacks.finish(receipts, complete) }
}

async function loadRemainingGiftPages(
  cursor: string | undefined, access: TypedGiftAccess, signal: AbortSignal, alive: () => boolean,
  apply: (page: GiftHistoryPage) => void,
): Promise<void> {
  const seen = new Set<string>()
  while (cursor && alive()) {
    if (seen.has(cursor)) throw new Error('Gift pagination cycle.')
    seen.add(cursor)
    const page = await access.list(cursor, signal)
    if (!alive()) return
    apply(page)
    cursor = page.nextCursor
  }
}

function giftStatus(): HTMLParagraphElement {
  const status = element('p', 'inbox-status')
  status.setAttribute('role', 'status')
  return status
}

function updateGiftCount(disclosure: HTMLDetailsElement, count: number): void {
  const summary = disclosure.querySelector('summary')
  if (summary) summary.textContent = count ? `Gifts · ${count} available` : 'Gifts'
}

function createGiftDisclosure(root: HTMLElement, ...content: HTMLElement[]): HTMLDetailsElement {
  const disclosure = element('details', 'inbox-gift-disclosure')
  disclosure.append(element('summary', 'inbox-title', 'Gifts'), ...content)
  root.append(disclosure)
  return disclosure
}

function createGiftHistoryToggle(change: (show: boolean) => void): HTMLButtonElement {
  let show = false
  const control = button('Show gift history', 'inbox-typed-history', () => {
    show = !show
    control.textContent = show ? 'Hide gift history' : 'Show gift history'
    change(show)
  })
  return control
}

function syncGiftControls({ root, reveal, busy, cursor, rows, showHistory, more, history, all }: {
  root: HTMLElement; reveal: HTMLElement; busy: boolean; cursor: string | undefined
  rows: Map<string, GiftView>; showHistory: boolean
  more: HTMLButtonElement; history: HTMLButtonElement; all: HTMLButtonElement
}): void {
  const locked = busy || reveal.childElementCount > 0
  for (const control of root.querySelectorAll<HTMLButtonElement>('button')) {
    if (!reveal.contains(control)) control.disabled = locked
  }
  more.hidden = !cursor || !showHistory
  history.hidden = !cursor && ![...rows.values()].some(gift => gift.status !== 'issued')
  all.hidden = !cursor && ![...rows.values()].some(gift => gift.status === 'issued')
}

export function createInboxTypedGifts(access: TypedGiftAccess, signal: AbortSignal, current: () => boolean): HTMLElement {
  const root = createUiSurface('section', 'inbox-list', 'dense')
  const status = giftStatus()
  const warning = giftStatus()
  const list = element('div', 'inbox-list')
  const reveal = element('div')
  const rows = new Map<string, GiftView>()
  let cursor: string | undefined
  let busy = false
  let loaded = false
  let pendingCount = 0
  let showHistory = false
  const alive = () => !signal.aborted && current()
  const refresh = button('Refresh gifts', 'inbox-typed-refresh', () => { void load() })
  const more = button('More gifts', 'inbox-typed-more', () => { void load(cursor) })
  const history = createGiftHistoryToggle(show => { showHistory = show; render() })
  const all = button('Claim available gifts', 'inbox-typed-all', () => { void claimAll() }, 'button button-primary')
  function sync(): void {
    syncGiftControls({ root, reveal, busy, cursor, rows, showHistory, more, history, all })
  }
  function render(): void {
    list.replaceChildren(...[...rows.values()].filter(gift => showHistory || gift.status === 'issued').map(gift => giftRow(gift, claim))
    sync()
  }
  async function run(action: () => Promise<void>): Promise<void> {
    if (!alive() || busy || reveal.childElementCount) return
    busy = true
    sync()
    try { await action() }
    catch (error) { if (alive()) { console.error('Gift request failed', error); status.textContent = 'Unable to complete gift request. Refresh or retry.' } }
    finally { busy = false; sync() }
  }
  async function load(before?: string): Promise<void> {
    await run(async () => {
      const page = await access.list(before, signal)
      if (!alive()) return
      if (before && page.nextCursor === before) throw new Error('Gift pagination did not advance.')
      if (!before) {
        pendingCount = page.pendingCount ?? page.items.filter(gift => gift.status === 'issued').length
        updateGiftCount(disclosure, pendingCount)
        if (!loaded) { disclosure.open = pendingCount > 0; loaded = true }
      }
      if (!before) rows.clear()
      for (const gift of page.items) rows.set(gift.key, gift)
      cursor = page.nextCursor
      status.textContent = rows.size ? '' : 'No gifts yet.'
      render()
    })
  }
  async function claimAll(): Promise<void> {
    await run(async () => {
      await loadRemainingGiftPages(cursor, access, signal, alive, page => {
        for (const gift of page.items) rows.set(gift.key, gift)
        cursor = page.nextCursor
        render()
      })
      if (alive()) await claimReceipts([...rows.values()].filter(gift => gift.status === 'issued'))
    })
  }
  async function claim(gifts: GiftView[]): Promise<void> { await run(() => claimReceipts(gifts)) }
  async function claimReceipts(gifts: GiftView[]): Promise<void> {
    await collectGiftReceipts(gifts, access, signal, alive, { received: result => {
      if (result.gift.status !== 'issued') updateGiftCount(disclosure, pendingCount = Math.max(0, pendingCount - 1))
      rows.set(result.gift.key, result.gift)
      if (result.inventoryRefreshFailed) warning.textContent = 'Gift claimed. Inventory could not refresh. Reconnect to refresh your inventory.'
      render()
    }, finish: (receipts, complete) => {
      if (complete && alive()) status.textContent = 'Gift claim complete.'
      if (alive() && receipts.length) {
        disclosure.open = true
        renderGiftReceipts(reveal, receipts, () => { reveal.replaceChildren(); sync() })
        sync()
      }
    } })
  }
  const disclosure = createGiftDisclosure(root, status, warning, reveal, list, all, history, refresh, more)
  void load()
  return root
}
