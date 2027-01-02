import { adminDialogs, reviewButton } from './adminDialog'
import { button, createUiSurface, element, statusText } from '@/ui/dom'
import { decodeGiftHistoryPage, decodeGiftView, type GiftIssueCommand, type GiftView } from '@/domain/progression/giftWire'
import { MAX_GIFT_MESSAGE_LENGTH, MAX_PAINT_GIFT_QUANTITY, MAX_SHOP_COIN_GIFT_QUANTITY, type GiftCatalogPage } from '@/domain/progression/gifting'
import { VEHICLE_SKINS, vehicleSkinSelection } from '@/domain/progression/vehicleSkins'
import { CAREER_REACTIONS, isCareerReactionId } from '@/domain/progression/careerReactions'
import { isPaintColor, paintOwner, paintRarity } from '@/domain/progression/carPaint'
import { RACER_CARD_FEATURES, RACER_CARD_RARITIES, type RacerCardRarity } from '@/domain/progression/racerCards'
import { shopDisplayName } from '@/ui/components/shopPreview'
import { giftArtwork, giftReceiptArtwork, shopGiftArtwork } from '@/ui/components/giftArtwork'
import { giftAlreadyOwned, type GiftOwnership } from './giftOwnership'
import { createGiftCommand, giftOptions, type GiftOption } from './giftSelection'
import {
  isPendingShopGift, matchesPendingGift, openShopGiftJournal, verifiedGiftBinding, type PendingShopGift, type ShopGiftJournal,
} from './shopGiftJournal'

export type GiftRequest = (route: string, body?: Record<string, unknown>) => Promise<unknown>
export interface GiftRecipient { mode: 'name' | 'id'; value: string; token: string }

function avatarPreview(option: GiftOption): { label: string; rarity: RacerCardRarity } | undefined {
  const preview = option.source?.kind === 'avatar' ? option.source.preview : undefined
  const rarity = RACER_CARD_RARITIES.find(candidate => candidate === preview?.rarity)
  return preview && typeof preview.label === 'string' && rarity ? { label: preview.label, rarity } : undefined
}

function label(option: GiftOption): string {
  const { kind, id } = option.candidate
  if (kind === 'shop-coins') return 'Shop coins'
  if (option.source?.kind === 'shop-cosmetic') return shopDisplayName(option.source.shopKey)
  const preview = avatarPreview(option)
  const title = preview ? `Avatar · ${preview.label} · ${preview.rarity}` : rewardName(kind, id)
  return [title, option.source ? `Release ${option.source.release}` : undefined].filter(value => value !== undefined).join(' · ')
}

function rewardName(kind: GiftOption['candidate']['kind'], id: string): string {
  const skin = kind === 'vehicle-skin' ? vehicleSkinSelection(id) : undefined
  if (skin === id) return VEHICLE_SKINS[skin].label
  if (kind === 'reaction' && isCareerReactionId(id)) return `Reaction · ${CAREER_REACTIONS[id].label}`
  if (kind === 'paint-can' && isPaintColor(id)) return `Paint · ${id} · ${paintRarity(paintOwner(id), id)}`
  if (kind === 'random-spray-can') return 'Random spray can'
  const rarity = cardRarity(id)
  if (kind === 'racer-card' && rarity) return `Racer card · ${id.split(':')[0]} · ${rarity}`
  const category = kind === 'racer-card' ? 'Racer card' : kind === 'avatar' ? 'Avatar' : kind
  return `${category} · ${readableRewardId(id)}`
}

function readableRewardId(id: string): string {
  return id.replaceAll(':', ' · ').replaceAll('-', ' ')
}

function cardRarity(id: string): RacerCardRarity | undefined {
  const featureId = id.split(':').at(-1)
  return RACER_CARD_RARITIES.find(rarity => RACER_CARD_FEATURES[rarity].id === featureId)
}

function historyLabel(gift: GiftView): string {
  switch (gift.rewardKind) {
    case 'shop-coins': return `${gift.quantity} Shop coins`
    case 'shop-cosmetic': return shopDisplayName(gift.shopKey)
    case 'racer-card':
    case 'avatar': return `${gift.reward.label} · ${gift.reward.rarity}`
    case 'vehicle-skin': return rewardName(gift.rewardKind, gift.skinId)
    case 'reaction': return CAREER_REACTIONS[gift.reactionId].label
    case 'paint-can': return `${rewardName(gift.rewardKind, gift.color)} × ${gift.quantity}`
    case 'random-spray-can': return `Random spray can × ${gift.quantity}`
  }
}

function giftKey(): string {
  return crypto.randomUUID().replaceAll('-', '')
}

function createGiftFields() {
  const status = statusText('admin-status')
  const search = element('input', 'admin-announcement-input')
  search.placeholder = 'Search rewards'
  search.setAttribute('aria-label', 'Search rewards')
  const select = element('select', 'admin-announcement-input')
  select.setAttribute('aria-label', 'Reward')
  const quantity = element('input', 'admin-announcement-input')
  quantity.type = 'number'
  quantity.min = '1'
  quantity.max = String(MAX_PAINT_GIFT_QUANTITY)
  quantity.value = '1'
  quantity.setAttribute('aria-label', 'Quantity')
  const message = element('textarea', 'admin-announcement-input')
  message.maxLength = MAX_GIFT_MESSAGE_LENGTH
  message.placeholder = 'Optional gift message'
  message.setAttribute('aria-label', 'Gift message')
  const preview = createUiSurface('div', 'admin-gift-preview', 'artwork')
  const review = element('p', 'admin-muted')
  review.setAttribute('aria-live', 'polite')
  const history = element('div', 'admin-list')
  const historyStatus = statusText('admin-status')
  return { status, search, select, quantity, message, review, history, preview, historyStatus }
}

interface GiftHistoryContext {
  request: GiftRequest
  recipient: GiftRecipient
  name: string
  valid: () => boolean
  blocked: () => boolean
  run: (action: () => Promise<void>) => Promise<void>
  history: HTMLElement
  historyStatus: HTMLElement
  status: HTMLElement
  loadHistory: (cursor?: string) => Promise<void>
}

async function readGiftHistory(context: GiftHistoryContext, cursor?: string): Promise<void> {
  const { request, recipient, name, valid, blocked, run, history, loadHistory } = context
  const result = decodeGiftHistoryPage(await request('gifts?v=2', { recipient, action: 'history', ...(cursor ? { cursor } : {}) }), 2)
  if (!valid()) return
  if (!result) throw new Error('Invalid gift history.')
  if (!cursor) history.replaceChildren()
  history.querySelector('[data-action="admin-gift-more"]')?.remove()
  for (const gift of result.items) {
    const row = createUiSurface('article', 'admin-case admin-gift-history-row', 'dense')
    const title = element('strong', '', `${historyLabel(gift)} · ${gift.status}`)
    row.append(title, element('p', '', gift.message ?? ''), element('p', 'admin-muted', new Date(gift.issuedAt).toLocaleString()))
    const artwork = giftReceiptArtwork(gift)
    if (artwork) row.prepend(artwork)
    if (gift.status === 'issued') row.append(reviewButton('Revoke gift', 'admin-gift-revoke', async () => {
      if (!valid() || blocked() || !await adminDialogs.confirm(`Revoke ${historyLabel(gift)} for ${name}?`, 'Revoke gift')) return
      void run(async () => {
        const response = await request('gifts?v=2', { recipient, action: 'revoke', key: gift.key }) as { gift?: unknown }
        if (!valid()) return
        const revoked = decodeGiftView(response.gift, 2)
        if (revoked?.status !== 'revoked' || revoked.key !== gift.key) throw new Error('Revocation not confirmed.')
        title.textContent = `${historyLabel(revoked)} · revoked`
        row.querySelector('[data-action="admin-gift-revoke"]')?.remove()
        context.status.textContent = 'Gift revoked.'
        await refreshGiftHistory(context)
      })
    }, 'tf-menu-action button-danger'))
    history.append(row)
  }
  const next = result.nextCursor
  if (next) history.append(button('More gifts', 'admin-gift-more', () => { if (!blocked()) void loadHistory(next) }, 'tf-menu-action'))
}

async function refreshGiftHistory(context: GiftHistoryContext, cursor?: string): Promise<void> {
  context.historyStatus.textContent = ''
  try { await readGiftHistory(context, cursor) }
  catch (error) {
    if (context.valid()) context.historyStatus.textContent = `History refresh failed · ${error instanceof Error ? error.message : 'Request failed.'}`
  }
}

function syncGiftPreview(preview: HTMLElement, quantity: HTMLInputElement, option: GiftOption | undefined): void {
  const kind = option?.candidate.kind
  quantity.hidden = kind !== 'paint-can' && kind !== 'random-spray-can' && kind !== 'shop-coins'
  quantity.max = String(kind === 'shop-coins' ? MAX_SHOP_COIN_GIFT_QUANTITY : MAX_PAINT_GIFT_QUANTITY)
  const artwork = option ? giftOptionArtwork(option) : undefined
  preview.replaceChildren(...(artwork ? [artwork] : []))
}

function giftOptionArtwork(option: GiftOption) {
  if (option.source?.kind === 'shop-cosmetic') return shopGiftArtwork(option.source.shopKey)
  return giftArtwork(option.candidate.kind, option.candidate.id, avatarPreview(option)?.rarity ?? cardRarity(option.candidate.id))
}

function optionKey(option: GiftOption): string {
  return JSON.stringify([option.candidate.kind, option.candidate.id, option.source?.release])
}

function mergeGiftOptions(options: GiftOption[], page: GiftCatalogPage): GiftOption[] {
  const merged = new Map(options.map(option => [optionKey(option), option]))
  for (const option of giftOptions(page)) merged.set(optionKey(option), option)
  return [...merged.values()]
}

function renderGiftOptions(select: HTMLSelectElement, options: GiftOption[], query: string, ownership?: GiftOwnership): void {
  const placeholder = element('option', '', 'Choose reward')
  placeholder.value = ''
  select.replaceChildren(placeholder)
  options.forEach((option, index) => {
    if (!label(option).toLowerCase().includes(query.toLowerCase())) return
    const owned = giftAlreadyOwned(option, ownership)
    const item = element('option', '', `${label(option)}${owned ? ' · Already owned' : ''}`)
    item.disabled = owned
    item.value = String(index)
    select.append(item)
  })
}

function availableGiftOption(select: HTMLSelectElement, options: GiftOption[], ownership?: GiftOwnership): GiftOption | undefined {
  const option = select.value === '' ? undefined : options[Number(select.value)]
  return option && !giftAlreadyOwned(option, ownership) ? option : undefined
}

function canCancelGiftReview(): Promise<boolean> {
  return adminDialogs.confirm('The send may have succeeded. Retry the same gift to verify it. Canceling and sending again could duplicate it. Cancel review?', 'Cancel review')
}

function giftActionLabel(pending: GiftIssueCommand | undefined, title: string | undefined, retry: boolean): string {
  if (!title) return 'Review gift'
  if (!pending) return `Review ${title}`
  const action = retry ? 'Retry sending' : 'Confirm sending'
  return `${action} ${title}`
}

function giftReview(name: string, title: string, command: GiftIssueCommand): string {
  const count = 'quantity' in command ? ` × ${command.quantity}` : ''
  return `Send ${title}${count} to ${name}. Message: ${command.message ?? 'None'}.`
}

function pendingShopTitle(gift: PendingShopGift): string {
  return gift.rewardKind === 'shop-coins' ? 'Shop coins' : shopDisplayName(gift.shopKey)
}

function syncPendingShopPreview(preview: HTMLElement, quantity: HTMLInputElement, message: HTMLTextAreaElement, gift: PendingShopGift): void {
  quantity.hidden = gift.rewardKind !== 'shop-coins'
  quantity.max = String(MAX_SHOP_COIN_GIFT_QUANTITY)
  message.value = gift.message ?? ''
  if (gift.rewardKind === 'shop-coins') {
    quantity.value = String(gift.quantity)
    const artwork = giftArtwork('shop-coins', 'coins')
    preview.replaceChildren(...(artwork ? [artwork] : []))
  } else {
    preview.replaceChildren(shopGiftArtwork(gift.shopKey))
  }
}

interface GiftComposerControls {
  load: HTMLButtonElement
  search: HTMLInputElement
  select: HTMLSelectElement
  preview: HTMLElement
  quantity: HTMLInputElement
  message: HTMLTextAreaElement
  review: HTMLElement
  send: HTMLButtonElement
  cancel: HTMLButtonElement
  older: HTMLButtonElement
  refresh: HTMLButtonElement
  status: HTMLElement
  history: HTMLElement
  historyStatus: HTMLElement
}

function mountGiftComposer(root: HTMLElement, name: string, fields: GiftComposerControls): void {
  const composer = createUiSurface('section', 'admin-list', 'dense')
  composer.append(element('h4', '', 'Gift details'),
    element('p', 'admin-muted', 'Unreleased seasonal rewards are hidden. Owned rewards are disabled using the player lookup snapshot. The server checks ownership again when claimed.'),
    fields.load, fields.search, fields.select, fields.preview, fields.quantity, fields.message, fields.review,
    fields.send, fields.cancel, fields.older, fields.status)
  const history = createUiSurface('section', 'admin-list', 'dense')
  history.append(element('h4', '', 'Gift history'), fields.refresh, fields.historyStatus, fields.history)
  root.append(element('h3', '', `Send gift to ${name}`), composer, history)
}

function catalogActionLabel(state: 'idle' | 'loading' | 'loaded' | 'failed'): string {
  switch (state) {
    case 'loading': return 'Loading rewards…'
    case 'failed': return 'Retry catalog'
    case 'loaded': return 'Reload catalog'
    case 'idle': return 'Load reward catalog'
  }
}

function syncGiftControls(controls: GiftComposerControls, state: {
  busy: boolean
  pending: GiftIssueCommand | undefined
  nextWeek: number | undefined
  catalogState: 'idle' | 'loading' | 'loaded' | 'failed'
  retry: boolean
  name: string
  option: GiftOption | undefined
}): void {
  const { load, search, select, preview, quantity, message, review, send, cancel, older, refresh } = controls
  const { busy, pending, nextWeek, catalogState, retry, name, option } = state
  const shopGift = isPendingShopGift(pending) ? pending : undefined
  const title = shopGift ? pendingShopTitle(shopGift) : option ? label(option) : undefined
  const locked = busy || pending !== undefined
  search.disabled = select.disabled = locked || catalogState === 'idle'
  quantity.disabled = message.disabled = locked
  load.disabled = locked
  load.textContent = catalogActionLabel(catalogState)
  older.disabled = locked || nextWeek === undefined
  refresh.disabled = locked
  cancel.hidden = !pending
  cancel.disabled = busy
  send.disabled = busy || (!pending && !option)
  send.textContent = busy && retry && pending ? 'Sending gift…' : giftActionLabel(pending, title, retry)
  if (shopGift) syncPendingShopPreview(preview, quantity, message, shopGift)
  else syncGiftPreview(preview, quantity, option)
  review.textContent = pending && title ? giftReview(name, title, pending) : ''
}

function createGiftActions(actions: {
  load: () => void
  submit: () => void
  cancel: () => void
  older: () => void
  history: () => void
}) {
  return {
    load: button('Load reward catalog', 'admin-gift-load', actions.load, 'tf-menu-action'),
    send: button('Review gift', 'admin-gift-review', actions.submit, 'tf-menu-action tf-menu-action--primary'),
    cancel: button('Cancel review', 'admin-gift-cancel', actions.cancel, 'tf-menu-action'),
    older: button('Load older releases', 'admin-gift-older', actions.older, 'tf-menu-action'),
    refresh: button('Gift history', 'admin-gift-history', actions.history, 'tf-menu-action'),
  }
}

function createGiftRunner(isBusy: () => boolean, setBusy: (value: boolean) => void, valid: () => boolean, sync: () => void, status: HTMLElement) {
  return async (action: () => Promise<void>): Promise<void> => {
    if (isBusy() || !valid()) return
    setBusy(true)
    sync()
    try { await action() }
    catch (error) { if (valid()) status.textContent = error instanceof Error ? error.message : 'Gift request failed.' }
    finally { setBusy(false); sync() }
  }
}

interface GiftReviewContext {
  request: GiftRequest
  recipient: GiftRecipient
  valid: () => boolean
  selected: () => GiftOption | undefined
  busy: () => boolean
  run: GiftHistoryContext['run']
  sync: () => void
  readHistory: () => Promise<void>
  fields: ReturnType<typeof createGiftFields>
}

function createGiftReview(context: GiftReviewContext) {
  const { request, recipient, valid, selected, busy, run, sync, readHistory } = context
  const { status, select, quantity, message } = context.fields
  let pending: GiftIssueCommand | undefined
  let journal: ShopGiftJournal | undefined
  let retry = false
  async function restoreReview(): Promise<void> {
    status.textContent = 'Checking for a pending Shop gift…'
    try {
      journal = await openShopGiftJournal(recipient.token)
      if (!valid()) return
      pending = journal.pending()
      retry = pending !== undefined
      status.textContent = retry ? 'The previous send may have succeeded. Retry to verify the same gift.' : ''
    } catch {
      if (valid()) status.textContent = 'Could not open Shop gift recovery. Check gift history before sending.'
    }
  }
  async function cancelReview(): Promise<void> {
    if (!valid() || busy() || !pending || (retry && !await canCancelGiftReview())) return
    try {
      if (isPendingShopGift(pending)) {
        if (retry) journal?.forget(pending)
        status.textContent = ''
      }
      pending = undefined
      retry = false
      sync()
    } catch {
      status.textContent = 'Could not discard the pending Shop gift. Retry the same send to verify it.'
    }
  }
  async function submit(): Promise<void> {
    if (!valid() || busy()) return
    if (!pending) {
      try {
        const option = selected()
        if (!option) throw new Error('Choose a reward.')
        retry = false
        pending = createGiftCommand(option, giftKey(), quantity.hidden ? 1 : Number(quantity.value), message.value)
        sync()
      }
      catch (error) { status.textContent = error instanceof Error ? error.message : 'Invalid gift.' }
      return
    }
    const command = pending
    await run(async () => {
      if (isPendingShopGift(command)) {
        if (!journal) throw new Error('Shop gift recovery is unavailable. Look up the player again before sending.')
        journal.remember(command)
      }
      retry = true
      const result = await request('gifts?v=2', { recipient, action: 'issue', gift: command }) as { gift?: unknown }
      if (!valid()) return
      const gift = decodeGiftView(result.gift, 2)
      if (!gift || gift.key !== command.key || (isPendingShopGift(command) && !matchesPendingGift(command, gift)))
        throw new Error('Gift receipt could not be verified. Retry the same request.')
      if (isPendingShopGift(command)) journal?.forget(command)
      pending = undefined
      retry = false
      select.value = ''
      status.textContent = `Gift saved · ${gift.status}`
      await readHistory()
    })
  }
  return { restoreReview, cancelReview, submit, get pending() { return pending }, get retry() { return retry } }
}

export function createAdminGiftPanel(request: GiftRequest, recipient: GiftRecipient, name: string, current: () => boolean, ownership?: GiftOwnership): HTMLElement {
  const root = createUiSurface('section', 'admin-case')
  const fields = createGiftFields()
  const { status, search, select, history, historyStatus } = fields
  let options: GiftOption[] = []
  let nextWeek: number | undefined
  let busy = verifiedGiftBinding(recipient.token)
  let catalogState: 'idle' | 'loading' | 'loaded' | 'failed' = 'idle'
  const valid = () => current() && root.parentElement !== null
  const actions = createGiftActions({
    load: () => { if (!review.pending) void loadCatalog() },
    submit: () => void review.submit(),
    cancel: () => review.cancelReview(),
    older: () => void loadCatalog(nextWeek),
    history: () => void loadHistory(),
  })
  const selected = () => availableGiftOption(select, options, ownership)
  const controls = { ...fields, ...actions }
  function sync(): void {
    syncGiftControls(controls, { busy, pending: review.pending, nextWeek, catalogState, retry: review.retry, name, option: selected() })
  }
  function filter(): void {
    renderGiftOptions(select, options, search.value, ownership)
    sync()
  }
  const run = createGiftRunner(() => busy, value => { busy = value }, valid, sync, status)
  async function loadCatalog(week?: number): Promise<void> {
    if (busy || !valid()) return
    catalogState = 'loading'
    status.textContent = 'Loading reward catalog…'
    await run(async () => {
      try {
        const page = await request(week === undefined ? 'gift-catalog?v=2' : `gift-catalog?v=2&beforeWeek=${week}`) as GiftCatalogPage
        if (!valid()) return
        if (!Array.isArray(page.candidates) || !Array.isArray(page.released)) throw new Error('Invalid gift catalog.')
        options = mergeGiftOptions(options, page)
        nextWeek = page.nextWeek
        catalogState = 'loaded'
        filter()
        status.textContent = 'Catalog loaded.'
      } catch (error) {
        catalogState = 'failed'
        throw error
      }
    })
  }
  function readHistory(cursor?: string): Promise<void> {
    return refreshGiftHistory({
      request, recipient, name, valid, blocked: () => busy || Boolean(review.pending),
      run, history, historyStatus, status, loadHistory,
    }, cursor)
  }
  const review = createGiftReview({ request, recipient, valid, selected, busy: () => busy, run, sync, readHistory, fields })
  async function loadHistory(cursor?: string): Promise<void> { await run(() => readHistory(cursor)) }
  search.addEventListener('input', filter)
  select.addEventListener('change', sync)
  mountGiftComposer(root, name, controls)
  filter()
  if (busy) void review.restoreReview().finally(() => {
    busy = false
    if (valid()) sync()
  })
  return root
}
