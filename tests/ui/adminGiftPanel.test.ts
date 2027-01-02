// @vitest-environment jsdom
import { adminDialogs } from '@/ui/admin/adminDialog'
import { webcrypto } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { INBOX_RETENTION_MS } from '@/domain/progression/inbox'
import { decodeGiftOwnership } from '@/ui/admin/giftOwnership'
import { createAdminGiftPanel, type GiftRecipient, type GiftRequest } from '@/ui/admin/adminGiftPanel'

function receipt(key: string) {
  const issuedAt = 1000
  return { key, rewardKind: 'random-spray-can', quantity: 1, status: 'issued',
    issuedAt, expiresAt: issuedAt + INBOX_RETENTION_MS }
}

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
    const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(false)
    click('cancel')
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('could duplicate'), expect.any(String))
    confirm.mockRestore()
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
  it('preserves a successful send when history refresh fails', async () => {
    const request = vi.fn<GiftRequest>().mockImplementation(async (_route, body) => {
      if (!body) return { candidates: [{ kind: 'random-spray-can', id: 'random', availability: 'available' }], released: [] }
      if (body.action === 'issue') {
        const command = body.gift as { key: string }
        return { gift: receipt(command.key) }
      }
      throw new Error('History offline')
    })
    const panel = createAdminGiftPanel(request, { mode: 'name', value: 'Alex', token: 'token' }, 'Alex', () => true)
    document.createElement('div').append(panel)
    panel.querySelector<HTMLButtonElement>('[data-action="admin-gift-load"]')?.click()
    await vi.waitFor(() => expect(panel.textContent).toContain('Catalog loaded.'))
    const select = panel.querySelector('select')
    if (!select) throw new Error('Missing reward selection')
    select.value = '0'
    select.dispatchEvent(new Event('change'))
    const send = panel.querySelector<HTMLButtonElement>('[data-action="admin-gift-review"]')
    send?.click()
    send?.click()
    await vi.waitFor(() => expect(panel.textContent).toContain('History refresh failed · History offline'))
    expect(panel.textContent).toContain('Gift saved · issued')
    expect(select.value).toBe('')
    expect(send?.disabled).toBe(true)
  })

  it('verifies the revoked key and preserves success if history refresh fails', async () => {
    const key = 'a'.repeat(32)
    let histories = 0
    let revokes = 0
    const request = vi.fn<GiftRequest>().mockImplementation(async (_route, body) => {
      if (body?.action === 'history') {
        if (histories++ === 0) return { items: [receipt(key)] }
        throw new Error('History offline')
      }
      if (body?.action === 'revoke') {
        const revokedAt = 1001
        return { gift: { ...receipt(revokes++ === 0 ? 'b'.repeat(32) : key), status: 'revoked', revokedAt } }
      }
      throw new Error('Unexpected request')
    })
    const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
    const panel = createAdminGiftPanel(request, { mode: 'name', value: 'Alex', token: 'token' }, 'Alex', () => true)
    document.createElement('div').append(panel)
    panel.querySelector<HTMLButtonElement>('[data-action="admin-gift-history"]')?.click()
    await vi.waitFor(() => expect(panel.querySelector('[data-action="admin-gift-revoke"]')).not.toBeNull())
    const revoke = panel.querySelector<HTMLButtonElement>('[data-action="admin-gift-revoke"]')
    revoke?.click()
    await vi.waitFor(() => expect(panel.textContent).toContain('Revocation not confirmed.'))
    revoke?.click()
    await vi.waitFor(() => expect(panel.textContent).toContain('History refresh failed · History offline'))
    expect(panel.textContent).toContain('Gift revoked.')
    expect(panel.querySelector('[data-action="admin-gift-revoke"]')).toBeNull()
    confirm.mockRestore()
  })
  it('previews a released configured avatar with its server label and rarity', async () => {
    const request = vi.fn<GiftRequest>().mockResolvedValue({
      candidates: [{ kind: 'avatar', id: 'blue:winter', availability: 'after-release' }],
      released: [{ kind: 'avatar', id: 'blue:winter', release: 'winter', preview: { label: 'Winter racer', rarity: 'Legendary' } }],
    })
    const panel = createAdminGiftPanel(request, { mode: 'name', value: 'Alex', token: 'token' }, 'Alex', () => true)
    document.createElement('div').append(panel)
    panel.querySelector<HTMLButtonElement>('[data-action="admin-gift-load"]')?.click()
    await vi.waitFor(() => expect(panel.textContent).toContain('Catalog loaded.'))
    const select = panel.querySelector('select')
    if (!select) throw new Error('Missing reward selection')
    expect(select.textContent).toContain('Winter racer · Legendary')
    select.value = '0'
    select.dispatchEvent(new Event('change'))
    expect(panel.querySelector('.admin-gift-preview img')?.getAttribute('alt')).toContain('Legendary')
  })
})

describe('admin Shop gift recovery', () => {
  const binding = 'a'.repeat(64)
  const recipient = { mode: 'name' as const, value: 'Alex', token: binding }
  const catalog = { candidates: [{ kind: 'shop-coins', id: 'coins', availability: 'available' }], released: [] }

  beforeEach(() => {
    vi.stubGlobal('crypto', webcrypto)
    window.sessionStorage.clear()
  })
  afterEach(() => {
    window.sessionStorage.clear()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  function mount(request: GiftRequest, identity: GiftRecipient = recipient) {
    const host = document.createElement('div')
    const panel = createAdminGiftPanel(request, identity, 'Alex', () => true)
    host.append(panel)
    const action = (name: string) => {
      const button = panel.querySelector<HTMLButtonElement>(`[data-action="admin-gift-${name}"]`)
      if (!button) throw new Error(`Missing gift action ${name}.`)
      return button
    }
    return { panel, action }
  }

  async function reviewCoins(request: GiftRequest) {
    const view = mount(request)
    await vi.waitFor(() => expect(view.action('load').disabled).toBe(false))
    view.action('load').click()
    await vi.waitFor(() => expect(view.panel.textContent).toContain('Catalog loaded.'))
    const select = view.panel.querySelector('select')
    const quantity = view.panel.querySelector<HTMLInputElement>('[aria-label="Quantity"]')
    const message = view.panel.querySelector<HTMLTextAreaElement>('[aria-label="Gift message"]')
    if (!select || !quantity || !message) throw new Error('Missing gift fields.')
    select.value = '0'
    select.dispatchEvent(new Event('change'))
    quantity.value = '125'
    message.value = 'Thanks for racing'
    view.action('review').click()
    expect(view.panel.textContent).toContain('Send Shop coins × 125 to Alex. Message: Thanks for racing.')
    return view
  }

  it('restores the same immutable send only after a matching lookup and explicit retry', async () => {
    const first = vi.fn<GiftRequest>().mockResolvedValueOnce(catalog).mockRejectedValueOnce(new Error('Connection lost'))
    const original = await reviewCoins(first)
    expect(first).toHaveBeenCalledTimes(1)
    expect(window.sessionStorage.length).toBe(0)
    original.action('review').click()
    await vi.waitFor(() => expect(original.panel.textContent).toContain('Connection lost'))
    const command = first.mock.calls[1]?.[1]?.gift as { key: string; quantity: number; rewardKind: string; message: string }
    const journalKey = window.sessionStorage.key(0)
    if (!journalKey) throw new Error('Missing Shop gift journal.')
    const saved = window.sessionStorage.getItem(journalKey)
    if (!saved) throw new Error('Missing saved Shop gift.')
    expect(JSON.parse(saved)).toEqual(command)
    expect(`${journalKey}${saved}`).not.toContain(binding)
    expect(`${journalKey}${saved}`).not.toContain(recipient.value)
    original.panel.remove()

    const otherRequest = vi.fn<GiftRequest>()
    const other = mount(otherRequest, { ...recipient, token: 'b'.repeat(64) })
    await vi.waitFor(() => expect(other.action('load').disabled).toBe(false))
    expect(other.action('review').textContent).toBe('Review gift')
    expect(otherRequest).not.toHaveBeenCalled()
    other.panel.remove()

    const request = vi.fn<GiftRequest>().mockResolvedValueOnce({ gift: {
      ...command, status: 'issued', issuedAt: 1000, expiresAt: 1000 + INBOX_RETENTION_MS,
    } }).mockResolvedValueOnce({ items: [] })
    const verified = { mode: 'id' as const, value: '123', token: binding }
    const restored = mount(request, verified)
    await vi.waitFor(() => expect(restored.action('review').textContent).toBe('Retry sending Shop coins'))
    expect(restored.panel.textContent).toContain('Send Shop coins × 125 to Alex. Message: Thanks for racing.')
    expect(restored.action('load').disabled).toBe(true)
    expect(request).not.toHaveBeenCalled()
    restored.action('review').click()
    await vi.waitFor(() => expect(restored.panel.textContent).toContain('Gift saved · issued'))
    expect(request).toHaveBeenNthCalledWith(1, 'gifts?v=2', { recipient: verified, action: 'issue', gift: command })
    expect(window.sessionStorage.length).toBe(0)
  })

  it('keeps the restored review after decline and forgets it only after explicit abandonment', async () => {
    const first = vi.fn<GiftRequest>().mockResolvedValueOnce(catalog).mockRejectedValueOnce(new Error('Timed out'))
    const original = await reviewCoins(first)
    original.action('review').click()
    await vi.waitFor(() => expect(original.panel.textContent).toContain('Timed out'))
    original.panel.remove()

    const request = vi.fn<GiftRequest>()
    const restored = mount(request)
    await vi.waitFor(() => expect(restored.action('review').textContent).toBe('Retry sending Shop coins'))
    const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    restored.action('cancel').click()
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('could duplicate'), expect.any(String))
    expect(window.sessionStorage.length).toBe(1)
    expect(restored.action('review').textContent).toBe('Retry sending Shop coins')
    restored.action('cancel').click()
    await vi.waitFor(() => expect(window.sessionStorage.length).toBe(0))
    expect(restored.action('load').disabled).toBe(false)
    expect(request).not.toHaveBeenCalled()
  })

  it('prevents a Shop request when the replay command cannot be recorded', async () => {
    const request = vi.fn<GiftRequest>().mockResolvedValueOnce(catalog)
    const view = await reviewCoins(request)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Storage unavailable') })
    view.action('review').click()
    await vi.waitFor(() => expect(view.panel.textContent).toContain('Storage unavailable'))
    expect(request).toHaveBeenCalledTimes(1)
    expect(view.action('review').textContent).toBe('Confirm sending Shop coins')
  })
})
