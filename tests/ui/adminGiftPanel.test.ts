// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { decodeGiftOwnership } from '@/ui/admin/giftOwnership'
import { createAdminGiftPanel, type GiftRequest } from '@/ui/admin/adminGiftPanel'

describe('admin gift panel', () => {
  it('requires confirmation and retries with the same recipient and command', async () => {
    const recipient = { mode: 'name' as const, value: 'Alex', token: 'recipient-token' }
    const request = vi.fn<GiftRequest>().mockResolvedValueOnce({
      candidates: [{ kind: 'random-spray-can', id: 'random', availability: 'available' }],
      released: [],
    }).mockRejectedValue(new Error('Connection lost'))
    const host = document.createElement('div')
    const panel = createAdminGiftPanel(request, recipient, 'Alex', () => true)
    host.append(panel)
    const click = (action: string) => panel.querySelector<HTMLButtonElement>(`[data-action="admin-gift-${action}"]`)?.click()
    click('load')
    await vi.waitFor(() => expect(panel.textContent).toContain('Catalog loaded.'))
    const select = panel.querySelector('select')
    if (!select) throw new Error('Missing reward selection')
    const quantity = panel.querySelector<HTMLInputElement>('[aria-label="Quantity"]')
    expect(quantity?.hidden).toBe(true)
    select.value = '0'
    select.dispatchEvent(new Event('change'))
    expect(quantity?.hidden).toBe(false)
    click('review')
    expect(panel.textContent).toContain('Send Random spray can × 1 to Alex.')
    expect(panel.querySelector('[data-action="admin-gift-review"]')?.textContent).toContain('Confirm sending Random spray can')
    expect(request).toHaveBeenCalledTimes(1)
    click('review')
    await vi.waitFor(() => expect(panel.textContent).toContain('Connection lost'))
    expect(panel.querySelector('[data-action="admin-gift-review"]')?.textContent).toContain('Retry sending Random spray can')
    click('review')
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(3))
    expect(request.mock.calls[1]).toEqual(request.mock.calls[2])
    expect(request.mock.calls[1]?.[1]).toMatchObject({ recipient, action: 'issue', gift: { rewardKind: 'random-spray-can', quantity: 1 } })
  })
  it('shows reward names and hides quantity for unique rewards', async () => {
    const request = vi.fn<GiftRequest>().mockResolvedValue({
      candidates: [{ kind: 'reaction', id: 'seriously', availability: 'available' }],
      released: [],
    })
    const panel = createAdminGiftPanel(request, { mode: 'name', value: 'Alex', token: 'token' }, 'Alex', () => true)
    document.createElement('div').append(panel)
    panel.querySelector<HTMLButtonElement>('[data-action="admin-gift-load"]')?.click()
    await vi.waitFor(() => expect(panel.textContent).toContain('Catalog loaded.'))
    const select = panel.querySelector('select')
    if (!select) throw new Error('Missing reward selection')
    expect(select.textContent).toContain('Reaction · Seriously?')
    select.value = '0'
    select.dispatchEvent(new Event('change'))
    expect(panel.querySelector<HTMLInputElement>('[aria-label="Quantity"]')?.hidden).toBe(true)
    panel.querySelector<HTMLButtonElement>('[data-action="admin-gift-review"]')?.click()
    expect(panel.textContent).toContain('Send Reaction · Seriously? to Alex.')
  })
  it('offers a catalog retry after a failed load', async () => {
    const request = vi.fn<GiftRequest>().mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({
      candidates: [],
      released: [],
    })
    const panel = createAdminGiftPanel(request, { mode: 'name', value: 'Alex', token: 'token' }, 'Alex', () => true)
    document.createElement('div').append(panel)
    const load = panel.querySelector<HTMLButtonElement>('[data-action="admin-gift-load"]')
    if (!load) throw new Error('Missing catalog action')
    load.click()
    await vi.waitFor(() => expect(load.textContent).toBe('Retry catalog'))
    expect(panel.textContent).toContain('Offline')
    load.click()
    await vi.waitFor(() => expect(load.textContent).toBe('Reload catalog'))
  })
  it('disables snapshot-owned unique rewards and leaves paint available', async () => {
    const request = vi.fn<GiftRequest>().mockResolvedValue({
      candidates: [
        { kind: 'reaction', id: 'seriously', availability: 'available' },
        { kind: 'random-spray-can', id: 'random', availability: 'available' },
      ],
      released: [],
    })
    const ownership = decodeGiftOwnership({
      ownedOutfits: [],
      driverProgress: { totalXp: 0, mastery: {}, giftedReactionIds: ['seriously'] },
    })
    const panel = createAdminGiftPanel(request, { mode: 'name', value: 'Alex', token: 'token' }, 'Alex', () => true, ownership)
    document.createElement('div').append(panel)
    panel.querySelector<HTMLButtonElement>('[data-action="admin-gift-load"]')?.click()
    await vi.waitFor(() => expect(panel.textContent).toContain('Catalog loaded.'))
    const select = panel.querySelector('select')
    if (!select) throw new Error('Missing reward selection')
    expect(select.options[1]?.disabled).toBe(true)
    expect(select.options[1]?.textContent).toContain('Already owned')
    expect(select.options[2]?.disabled).toBe(false)
    select.value = '0'
    select.dispatchEvent(new Event('change'))
    expect(panel.querySelector<HTMLButtonElement>('[data-action="admin-gift-review"]')?.disabled).toBe(true)
  })
})
