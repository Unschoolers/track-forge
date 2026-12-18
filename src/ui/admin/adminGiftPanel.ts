import { button, createUiSurface, element } from '@/ui/dom'
import { decodeGiftHistoryPage, decodeGiftView, type GiftIssueCommand, type GiftView } from '@/domain/progression/giftWire'
import { MAX_GIFT_MESSAGE_LENGTH, MAX_PAINT_GIFT_QUANTITY, type GiftCatalogPage } from '@/domain/progression/gifting'
import { VEHICLE_SKINS, vehicleSkinSelection } from '@/domain/progression/vehicleSkins'
import { CAREER_REACTIONS, isCareerReactionId } from '@/domain/progression/careerReactions'
import { isPaintColor, paintOwner, paintRarity } from '@/domain/progression/carPaint'
import { RACER_CARD_FEATURES, RACER_CARD_RARITIES, type RacerCardRarity } from '@/domain/progression/racerCards'
import { outfitCar } from '@/domain/progression/outfits'
import { racerPortrait } from '@/presentation/racerArtwork'
import { createGiftCommand, giftOptions, type GiftOption } from './giftSelection'

export type GiftRequest = (route: string, body?: Record<string, unknown>) => Promise<unknown>
export interface GiftRecipient { mode: 'name' | 'id'; value: string; token: string }

function label(option: GiftOption): string {
  const { kind, id } = option.candidate
  const title = rewardName(kind, id)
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
  return `${category} · ${id.replaceAll('-', ' ')}`
}

function cardRarity(id: string): RacerCardRarity | undefined {
  const featureId = id.split(':').at(-1)
  return RACER_CARD_RARITIES.find(rarity => RACER_CARD_FEATURES[rarity].id === featureId)
}

function portrait(id: string, rarity?: RacerCardRarity): HTMLImageElement | undefined {
  const car = outfitCar(id)
  if (!car || !rarity) return
  const image = element('img', 'admin-driver-avatar')
  image.src = racerPortrait(car, rarity)
  image.alt = `${car} · ${rarity}`
  return image
}

function historyLabel(gift: GiftView): string {
  switch (gift.rewardKind) {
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
  const status = element('p', 'admin-status')
  status.setAttribute('role', 'status')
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
  const preview = element('div', 'admin-list')
  const review = element('p', 'admin-muted')
  const history = element('div', 'admin-list')
  return { status, search, select, quantity, message, review, history, preview }
}

interface GiftHistoryContext {
  request: GiftRequest
  recipient: GiftRecipient
  name: string
  valid: () => boolean
  blocked: () => boolean
  run: (action: () => Promise<void>) => Promise<void>
  history: HTMLElement
  loadHistory: (cursor?: string) => Promise<void>
}

async function readGiftHistory(context: GiftHistoryContext, cursor?: string): Promise<void> {
  const { request, recipient, name, valid, blocked, run, history, loadHistory } = context
  const result = decodeGiftHistoryPage(await request('gifts', { recipient, action: 'history', ...(cursor ? { cursor } : {}) }))
  if (!valid()) return
  if (!result) throw new Error('Invalid gift history.')
  if (!cursor) history.replaceChildren()
  history.querySelector('[data-action="admin-gift-more"]')?.remove()
  for (const gift of result.items) {
    const row = createUiSurface('article', 'admin-case', 'dense')
    row.append(element('strong', '', `${historyLabel(gift)} · ${gift.status}`), element('p', '', gift.message ?? ''), element('p', 'admin-muted', new Date(gift.issuedAt).toLocaleString()))
    if (gift.rewardKind === 'racer-card' || gift.rewardKind === 'avatar') {
      const image = portrait(gift.rewardId, gift.reward.rarity)
      if (image) row.prepend(image)
    }
    if (gift.status === 'issued') row.append(button('Revoke gift', 'admin-gift-revoke', () => {
      if (!valid() || blocked() || !window.confirm(`Revoke this unclaimed gift for ${name}?`)) return
      void run(async () => {
        const response = await request('gifts', { recipient, action: 'revoke', key: gift.key }) as { gift?: unknown }
        if (!valid()) return
        if (decodeGiftView(response.gift)?.status !== 'revoked') throw new Error('Revocation not confirmed.')
        await readGiftHistory(context)
      })
    }, 'tf-menu-action button-danger'))
    history.append(row)
  }
  const next = result.nextCursor
  if (next) history.append(button('More gifts', 'admin-gift-more', () => { if (!blocked()) void loadHistory(next) }, 'tf-menu-action'))
}

function syncGiftPreview(preview: HTMLElement, quantity: HTMLInputElement, option: GiftOption | undefined): void {
  const kind = option?.candidate.kind
  quantity.hidden = kind !== 'paint-can' && kind !== 'random-spray-can'
  const image = option && kind === 'racer-card' ? portrait(option.candidate.id, cardRarity(option.candidate.id)) : undefined
  preview.replaceChildren(...(image ? [image] : []))
}

function optionKey(option: GiftOption): string {
  return JSON.stringify([option.candidate.kind, option.candidate.id, option.source?.release])
}

function mergeGiftOptions(options: GiftOption[], page: GiftCatalogPage): GiftOption[] {
  const merged = new Map(options.map(option => [optionKey(option), option]))
  for (const option of giftOptions(page)) merged.set(optionKey(option), option)
  return [...merged.values()]
}

function renderGiftOptions(select: HTMLSelectElement, options: GiftOption[], query: string): void {
  const placeholder = element('option', '', 'Choose reward')
  placeholder.value = ''
  select.replaceChildren(placeholder)
  options.forEach((option, index) => {
    if (!label(option).toLowerCase().includes(query.toLowerCase())) return
    const item = element('option', '', label(option))
    item.value = String(index)
    select.append(item)
  })
}

export function createAdminGiftPanel(request: GiftRequest, recipient: GiftRecipient, name: string, current: () => boolean): HTMLElement {
  const root = createUiSurface('section', 'admin-case')
  const { status, search, select, quantity, message, review, history, preview } = createGiftFields()
  let options: GiftOption[] = []
  let nextWeek: number | undefined
  let pending: GiftIssueCommand | undefined
  let busy = false
  const valid = () => current() && root.parentElement !== null
  const send = button('Review gift', 'admin-gift-review', () => { void submit() }, 'tf-menu-action tf-menu-action--primary')
  const cancel = button('Cancel review', 'admin-gift-cancel', () => { pending = undefined; sync() }, 'tf-menu-action')
  const older = button('Load older releases', 'admin-gift-older', () => { void loadCatalog(nextWeek) }, 'tf-menu-action')
  const refresh = button('Gift history', 'admin-gift-history', () => { void loadHistory() }, 'tf-menu-action')
  const selected = () => select.value === '' ? undefined : options[Number(select.value)]
  function sync(): void {
    const locked = busy || pending !== undefined
    search.disabled = select.disabled = quantity.disabled = message.disabled = locked
    older.disabled = locked || nextWeek === undefined
    refresh.disabled = locked
    cancel.hidden = !pending
    cancel.disabled = busy
    send.disabled = busy || (!pending && !select.value)
    send.textContent = pending ? 'Confirm / retry send' : 'Review gift'
    const option = selected()
    syncGiftPreview(preview, quantity, option)
    review.textContent = pending && option ? `Send to ${name}: ${label(option)} · ${quantity.hidden ? 1 : quantity.value} · ${pending.message ?? 'No message'}` : ''
  }
  function filter(): void {
    renderGiftOptions(select, options, search.value)
    sync()
  }
  async function run(action: () => Promise<void>): Promise<void> {
    if (busy || !valid()) return
    busy = true
    sync()
    try { await action() }
    catch (error) { if (valid()) status.textContent = error instanceof Error ? error.message : 'Gift request failed.' }
    finally { busy = false; sync() }
  }
  async function loadCatalog(week?: number): Promise<void> {
    await run(async () => {
      const page = await request(week === undefined ? 'gift-catalog' : `gift-catalog?beforeWeek=${week}`) as GiftCatalogPage
      if (!valid()) return
      if (!Array.isArray(page.candidates) || !Array.isArray(page.released)) throw new Error('Invalid gift catalog.')
      options = mergeGiftOptions(options, page)
      nextWeek = page.nextWeek
      filter()
      status.textContent = 'Catalog loaded.'
    })
  }
  async function submit(): Promise<void> {
    if (!valid() || busy) return
    if (!pending) {
      try {
        const option = selected()
        if (!option) throw new Error('Choose a reward.')
        pending = createGiftCommand(option, giftKey(), quantity.hidden ? 1 : Number(quantity.value), message.value)
        sync()
      }
      catch (error) { status.textContent = error instanceof Error ? error.message : 'Invalid gift.' }
      return
    }
    await run(async () => {
      const result = await request('gifts', { recipient, action: 'issue', gift: pending }) as { gift?: unknown }
      if (!valid()) return
      const gift = decodeGiftView(result.gift)
      if (!gift || gift.key !== pending?.key) throw new Error('Gift receipt could not be verified. Retry the same request.')
      pending = undefined
      status.textContent = `Gift saved · ${gift.status}`
      await readHistory()
    })
  }
  const readHistory = (cursor?: string): Promise<void> => readGiftHistory({ request, recipient, name, valid, blocked: () => busy || Boolean(pending), run, history, loadHistory }, cursor)
  async function loadHistory(cursor?: string): Promise<void> { await run(() => readHistory(cursor)) }
  search.addEventListener('input', filter)
  select.addEventListener('change', sync)
  root.append(element('h3', '', `Send gift to ${name}`), element('p', 'admin-muted', 'Seasonal rewards require a verified release. Existing ownership is checked when the gift is claimed.'), search, select, preview, quantity, message, review, send, cancel, older, refresh, status, history)
  root.prepend(button('Load reward catalog', 'admin-gift-load', () => { if (!pending) void loadCatalog() }, 'tf-menu-action'))
  filter()
  return root
}
