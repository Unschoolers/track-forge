// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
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
    expect(request).toHaveBeenCalledTimes(1)
    click('review')
    await vi.waitFor(() => expect(panel.textContent).toContain('Connection lost'))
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
  })
})
