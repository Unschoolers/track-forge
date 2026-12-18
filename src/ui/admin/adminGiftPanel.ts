import { button, createUiSurface, element } from '@/ui/dom'
import { decodeGiftHistoryPage, decodeGiftView, type GiftIssueCommand } from '@/domain/progression/giftWire'
import { MAX_GIFT_MESSAGE_LENGTH, MAX_PAINT_GIFT_QUANTITY, type GiftCatalogPage } from '@/domain/progression/gifting'
import { createGiftCommand, giftOptions, type GiftOption } from './giftSelection'

export type GiftRequest = (route: string, body?: Record<string, unknown>) => Promise<unknown>
export interface GiftRecipient { mode: 'name' | 'id'; value: string; token: string }

function label(option: GiftOption): string {
  return [option.candidate.kind, option.candidate.id, option.source?.release].filter(value => value !== undefined).join(' · ')
}

function giftKey(): string {
  return crypto.randomUUID().replaceAll('-', '')
}

export function createAdminGiftPanel(request: GiftRequest, recipient: GiftRecipient, name: string, current: () => boolean): HTMLElement {
  const root = createUiSurface('section', 'admin-case')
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
  const review = element('p', 'admin-muted')
  const history = element('div', 'admin-list')
  let options: GiftOption[] = []
  let nextWeek: number | undefined
  let pending: GiftIssueCommand | undefined
  let busy = false
  const valid = () => current() && root.parentElement !== null
  const send = button('Review gift', 'admin-gift-review', () => { void submit() }, 'tf-menu-action tf-menu-action--primary')
  const cancel = button('Cancel review', 'admin-gift-cancel', () => { pending = undefined; sync() }, 'tf-menu-action')
  const older = button('Load older releases', 'admin-gift-older', () => { void loadCatalog(nextWeek) }, 'tf-menu-action')
  const refresh = button('Gift history', 'admin-gift-history', () => { void loadHistory() }, 'tf-menu-action')
  function sync(): void {
    const locked = busy || pending !== undefined
    search.disabled = select.disabled = quantity.disabled = message.disabled = locked
    older.disabled = locked || nextWeek === undefined
    refresh.disabled = locked
    cancel.hidden = !pending
    cancel.disabled = busy
    send.disabled = busy || (!pending && !select.value)
    send.textContent = pending ? 'Confirm / retry send' : 'Review gift'
    review.textContent = pending ? `Send to ${name}: ${label(options[Number(select.value)])} · ${quantity.value} · ${pending.message ?? 'No message'}` : ''
  }
  function filter(): void {
    select.replaceChildren(element('option', '', 'Choose reward'))
    select.options[0].value = ''
    options.forEach((option, index) => {
      if (!label(option).toLowerCase().includes(search.value.toLowerCase())) return
      const item = element('option', '', label(option))
      item.value = String(index)
      select.append(item)
    })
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
      const merged = new Map(options.map(option => [label(option), option]))
      for (const option of giftOptions(page)) merged.set(label(option), option)
      options = [...merged.values()]
      nextWeek = page.nextWeek
      filter()
      status.textContent = 'Catalog loaded.'
    })
  }
  async function submit(): Promise<void> {
    if (!valid() || busy) return
    if (!pending) {
      try { pending = createGiftCommand(options[Number(select.value)], giftKey(), Number(quantity.value), message.value); sync() }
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
  async function readHistory(cursor?: string): Promise<void> {
    const result = decodeGiftHistoryPage(await request('gifts', { recipient, action: 'history', ...(cursor ? { cursor } : {}) }))
    if (!valid()) return
    if (!result) throw new Error('Invalid gift history.')
    if (!cursor) history.replaceChildren()
    history.querySelector('[data-action="admin-gift-more"]')?.remove()
    for (const gift of result.items) {
      const row = createUiSurface('article', 'admin-case', 'dense')
      row.append(element('strong', '', `${gift.rewardKind} · ${gift.status}`), element('p', '', gift.message ?? ''), element('p', 'admin-muted', new Date(gift.issuedAt).toLocaleString()))
      if (gift.status === 'issued') row.append(button('Revoke gift', 'admin-gift-revoke', () => {
        if (!valid() || busy || pending || !window.confirm(`Revoke this unclaimed gift for ${name}?`)) return
        void run(async () => {
          const response = await request('gifts', { recipient, action: 'revoke', key: gift.key }) as { gift?: unknown }
          if (!valid()) return
          if (decodeGiftView(response.gift)?.status !== 'revoked') throw new Error('Revocation not confirmed.')
          await readHistory()
        })
      }, 'tf-menu-action button-danger'))
      history.append(row)
    }
    const next = result.nextCursor
    if (next) history.append(button('More gifts', 'admin-gift-more', () => { if (!pending) void loadHistory(next) }, 'tf-menu-action'))
  }
  async function loadHistory(cursor?: string): Promise<void> { await run(() => readHistory(cursor)) }
  search.addEventListener('input', filter)
  select.addEventListener('change', sync)
  root.append(element('h3', '', `Send gift to ${name}`), search, select, quantity, message, review, send, cancel, older, refresh, status, history)
  root.prepend(button('Load reward catalog', 'admin-gift-load', () => { if (!pending) void loadCatalog() }, 'tf-menu-action'))
  filter()
  return root
}
