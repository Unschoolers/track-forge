// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import type { GiftView } from '@/domain/progression/giftWire'
import { createInboxTypedGifts } from '@/ui/modals/inboxTypedGifts'

function avatar(key: string, status: GiftView['status'] = 'issued'): GiftView {
  return {
    key, status, issuedAt: 1, expiresAt: 2, rewardKind: 'avatar', release: 'winter',
    rewardId: 'blue:winter', reward: { outfitId: 'blue:winter', label: 'Winter', rarity: 'Legendary' },
  }
}

function action(root: HTMLElement, name: string): HTMLButtonElement {
  const button = root.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)
  if (!button) throw new Error(`Missing action: ${name}`)
  return button
}

function continueReveal(root: HTMLElement): void {
  if (root.querySelector<HTMLElement>('.racer-reveal-card')?.dataset.revealed !== 'true')
    action(root, 'racer-reveal-skip').click()
  action(root, 'racer-reveal-flip').click()
}

afterEach(() => { document.body.replaceChildren() })

it('keeps both Shop receipts after a bulk claim when inventory refresh fails', async () => {
  const common = { status: 'issued', issuedAt: 1, expiresAt: 2 } as const
  const coins: GiftView = { ...common, key: 'credit', rewardKind: 'shop-coins', quantity: 250 }
  const finish: GiftView = {
    ...common, key: 'finish', rewardKind: 'shop-cosmetic', shopKey: { car: 'red', item: 'chrome' }, offerRevision: 3,
  }
  const claim = vi.fn(async (key: string) => ({
    gift: { ...(key === 'credit' ? coins : finish), status: 'claimed' as const }, inventoryRefreshFailed: key === 'finish',
  }))
  const root = createInboxTypedGifts({ list: async () => ({ items: [coins, finish] }), claim }, new AbortController().signal, () => true)
  document.body.append(root)
  await vi.waitFor(() => expect(action(root, 'inbox-typed-claim-credit').disabled).toBe(false))
  action(root, 'inbox-typed-all').click()
  await vi.waitFor(() => expect(root.textContent).toContain('250 Shop coins · Claimed'))
  expect(root.textContent).toContain('Red · Chrome · Claimed')
  expect(root.textContent).toContain('Inventory could not refresh')
  expect(claim).toHaveBeenCalledTimes(2)
  expect(root.querySelector('[data-action="inbox-typed-claim-credit"]')).toBeNull()
})

it('reveals claimed avatars with their actual rarity and advances to the receipt summary', async () => {
  const gift = avatar('one')
  const claim = vi.fn().mockResolvedValue({ gift: avatar('one', 'claimed'), inventoryRefreshFailed: false })
  const root = createInboxTypedGifts({ list: async () => ({ items: [gift] }), claim }, new AbortController().signal, () => true)
  document.body.append(root)
  await vi.waitFor(() => expect(action(root, 'inbox-typed-claim-one').disabled).toBe(false))
  action(root, 'inbox-typed-claim-one').click()
  await vi.waitFor(() => expect(root.querySelector('.racer-reveal-card')?.getAttribute('data-rarity')).toBe('Legendary'))
  continueReveal(root)
  expect(root.textContent).toContain('Winter · Legendary · Claimed')
  expect(claim).toHaveBeenCalledOnce()
})

it('reports already-owned gifts without playing a new reward reveal', async () => {
  const root = createInboxTypedGifts({
    list: async () => ({ items: [avatar('one')] }),
    claim: async () => ({ gift: avatar('one', 'already-owned'), inventoryRefreshFailed: false }),
  }, new AbortController().signal, () => true)
  document.body.append(root)
  await vi.waitFor(() => expect(action(root, 'inbox-typed-claim-one').disabled).toBe(false))
  action(root, 'inbox-typed-claim-one').click()
  await vi.waitFor(() => expect(root.textContent).toContain('Winter · Legendary · Already owned'))
  expect(root.querySelector('.racer-reveal-card')).toBeNull()
})

it('keeps the successful receipt visible when inventory refresh fails', async () => {
  const root = createInboxTypedGifts({
    list: async () => ({ items: [avatar('one')] }),
    claim: async () => ({ gift: avatar('one', 'claimed'), inventoryRefreshFailed: true }),
  }, new AbortController().signal, () => true)
  document.body.append(root)
  await vi.waitFor(() => expect(action(root, 'inbox-typed-claim-one').disabled).toBe(false))
  action(root, 'inbox-typed-claim-one').click()
  await vi.waitFor(() => expect(root.textContent).toContain('Inventory could not refresh'))
  expect(root.querySelector('.racer-reveal-card')).not.toBeNull()
})

it('claims gifts across pages and presents each claimed reward in order', async () => {
  const claim = vi.fn(async (key: string) => ({ gift: avatar(key, 'claimed'), inventoryRefreshFailed: false }))
  const list = vi.fn(async (cursor: string | undefined) => cursor
    ? { items: [avatar('two')] } : { items: [avatar('one')], nextCursor: 'next' })
  const root = createInboxTypedGifts({ list, claim }, new AbortController().signal, () => true)
  document.body.append(root)
  await vi.waitFor(() => expect(action(root, 'inbox-typed-all').disabled).toBe(false))
  action(root, 'inbox-typed-all').click()
  await vi.waitFor(() => expect(root.querySelector('.racer-reveal-card')).not.toBeNull())
  expect(claim.mock.calls.map(([key]) => key)).toEqual(['one', 'two'])
  continueReveal(root)
  expect(root.querySelector('.racer-reveal-card')).not.toBeNull()
  continueReveal(root)
  expect(root.querySelector('.racer-reveal-card')).toBeNull()
  action(root, 'inbox-typed-continue').click()
  expect(action(root, 'inbox-typed-refresh').disabled).toBe(false)
})

it('opens for pending gifts and keeps past gifts behind the history control', async () => {
  const root = createInboxTypedGifts({
    list: async () => ({ items: [avatar('one'), avatar('old', 'claimed')] }),
    claim: async () => ({ gift: avatar('one', 'claimed'), inventoryRefreshFailed: false }),
  }, new AbortController().signal, () => true)
  document.body.append(root)
  await vi.waitFor(() => expect(root.querySelector('details')?.open).toBe(true))
  expect(root.querySelectorAll('article')).toHaveLength(1)
  action(root, 'inbox-typed-history').click()
  expect(root.querySelectorAll('article')).toHaveLength(2)
  action(root, 'inbox-typed-history').click()
  expect(root.querySelectorAll('article')).toHaveLength(1)
})

it('leaves the gift disclosure closed when there are no pending gifts', async () => {
  const list = vi.fn(async () => ({ items: [avatar('old', 'claimed')] }))
  const root = createInboxTypedGifts({
    list,
    claim: async () => ({ gift: avatar('old', 'claimed'), inventoryRefreshFailed: false }),
  }, new AbortController().signal, () => true)
  document.body.append(root)
  await vi.waitFor(() => expect(action(root, 'inbox-typed-history').hidden).toBe(false))
  expect(root.querySelector('details')?.open).toBe(false)
  expect(root.querySelectorAll('article')).toHaveLength(0)
  root.querySelector('summary')?.click()
  action(root, 'inbox-typed-history').click()
  expect(root.querySelectorAll('article')).toHaveLength(1)
})

it('opens for pending gifts reported beyond the first page', async () => {
  const root = createInboxTypedGifts({
    list: async () => ({ items: [avatar('old', 'claimed')], nextCursor: 'next', pendingCount: 2 }),
    claim: async () => ({ gift: avatar('old', 'claimed'), inventoryRefreshFailed: false }),
  }, new AbortController().signal, () => true)
  document.body.append(root)
  await vi.waitFor(() => expect(root.querySelector('summary')?.textContent).toBe('Gifts · 2 available'))
  expect(root.querySelector('details')?.open).toBe(true)
  expect(root.querySelectorAll('article')).toHaveLength(0)
  expect(action(root, 'inbox-typed-all').hidden).toBe(false)
})

it('updates the available count after a claim', async () => {
  const root = createInboxTypedGifts({
    list: async () => ({ items: [avatar('one')], pendingCount: 3 }),
    claim: async () => ({ gift: avatar('one', 'claimed'), inventoryRefreshFailed: false }),
  }, new AbortController().signal, () => true)
  document.body.append(root)
  await vi.waitFor(() => expect(root.querySelector('summary')?.textContent).toBe('Gifts · 3 available'))
  action(root, 'inbox-typed-claim-one').click()
  await vi.waitFor(() => expect(root.querySelector('summary')?.textContent).toBe('Gifts · 2 available'))
})
