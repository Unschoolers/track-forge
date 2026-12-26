// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { createPlayersPanel } from '@/ui/admin/playersPanel'

describe('admin player lookup', () => {
  it('posts the entered ID and displays progress as read-only text', async () => {
    const request = vi.fn().mockResolvedValue({ displayName: 'Driver Name', progress: {
      inventory: { balance: 12, items: [{ color: 'blue', label: 'Blue', quantity: 12 }] }, ownedOutfits: ['car'],
    } })
    const panel = createPlayersPanel(request, () => true)
    const input = panel.querySelector<HTMLInputElement>('input')
    if (!input) throw new Error('Missing player ID input')
    input.value = 'Driver Name'
    panel.querySelector<HTMLButtonElement>('[data-action="admin-player-lookup"]')?.click()
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith({ mode: 'name', value: 'Driver Name' }))
    await vi.waitFor(() => expect(panel.textContent).toContain('Total · 12 cans'))
    expect(panel.textContent).toContain('Blue · 12')
    expect(panel.querySelector('pre')).toBeNull()
    expect(panel.querySelector('img')).toBeNull()
  })

  it('ignores stale lookups and reports request failures', async () => {
    let current = true
    const request = vi.fn().mockRejectedValue(new Error('Player not found.'))
    const panel = createPlayersPanel(request, () => current)
    const input = panel.querySelector<HTMLInputElement>('input')
    if (!input) throw new Error('Missing player ID input')
    input.value = 'player-1'
    current = false
    panel.querySelector<HTMLButtonElement>('[data-action="admin-player-lookup"]')?.click()
    expect(request).not.toHaveBeenCalled()
    current = true
    panel.querySelector<HTMLButtonElement>('[data-action="admin-player-lookup"]')?.click()
    await vi.waitFor(() => expect(panel.textContent).toContain('Player not found.'))
  })

  it('progressively reveals deep and over-100 player details', async () => {
    const manyFields = Object.fromEntries(Array.from({ length: 105 }, (_, index) => [`field-${index + 1}`, index + 1]))
    const deep = { first: { second: { third: { fourth: { fifth: 'nested value' } } } } }
    const manyEntries = Array.from({ length: 105 }, (_, index) => `entry-${index + 1}`)
    const request = vi.fn().mockResolvedValue({ progress: { seasonalProgress: { ...deep, manyFields, manyEntries } } })
    const panel = createPlayersPanel(request, () => true)
    const input = panel.querySelector<HTMLInputElement>('input')
    if (!input) throw new Error('Missing player ID input')
    input.value = 'player-1'
    panel.querySelector<HTMLButtonElement>('[data-action="admin-player-lookup"]')?.click()
    await vi.waitFor(() => expect(panel.textContent).toContain('Player progress loaded.'))

    const technical = panel.querySelector<HTMLElement>('.admin-technical')
    if (!technical) throw new Error('Missing technical details')
    expect(technical.hidden).toBe(true)
    panel.querySelector<HTMLButtonElement>('[data-action="admin-profile-diagnostics"]')?.click()
    expect(technical.hidden).toBe(false)
    expect(panel.querySelector<HTMLElement>('.admin-player-garage')?.hidden).toBe(true)
    const seasonal = technical.querySelector<HTMLDetailsElement>('[data-detail="Seasonal progress"]')
    if (!seasonal) throw new Error('Missing seasonal details')
    seasonal.open = true
    await vi.waitFor(() => expect(panel.textContent).toContain('Show nested details'))
    expect(panel.textContent).not.toContain('nested value')
    panel.querySelector<HTMLButtonElement>('[data-action="admin-player-expand-nested"]')?.click()
    expect(panel.textContent).toContain('nested value')

    const fieldNames = () => Array.from(panel.querySelectorAll('.admin-player-fields dt'), node => node.textContent)
    expect(fieldNames()).toContain('field-100')
    expect(fieldNames()).not.toContain('field-101')
    panel.querySelector<HTMLButtonElement>('[data-action="admin-player-more-fields"]')?.click()
    expect(fieldNames()).toContain('field-105')

    const entries = () => Array.from(panel.querySelectorAll('.admin-player-list li'), node => node.textContent)
    expect(entries()).toContain('entry-100')
    expect(entries()).not.toContain('entry-101')
    panel.querySelector<HTMLButtonElement>('[data-action="admin-player-more-entries"]')?.click()
    expect(entries()).toContain('entry-105')
  })
})

it('keeps name results private, exposes optional history failures and resets the lookup', async () => {
  const request = vi.fn().mockResolvedValue({
    displayName: 'Alex', id: '123456789', progress: { recentPaint: [], optionalData: { paintHistory: 'unavailable' } },
  })
  const panel = createPlayersPanel(request, () => true)
  const input = panel.querySelector('input')
  if (!input) throw new Error('Missing lookup')
  input.value = 'Alex'
  const click = (action: string) => panel.querySelector<HTMLButtonElement>(`[data-action="admin-${action}"]`)?.click()
  click('player-lookup')
  await vi.waitFor(() => expect(panel.textContent).toContain('Alex'))
  expect(panel.textContent).not.toContain('123456789')
  click('profile-history')
  expect(panel.querySelector<HTMLElement>('.admin-history')?.hidden).toBe(false)
  expect(panel.textContent).toContain('Paint history unavailable.')
  click('player-change')
  expect(panel.querySelector<HTMLElement>('.admin-player-lookup')?.hidden).toBe(false)
  expect(request).toHaveBeenCalledOnce()
  expect(panel.querySelector('.admin-technical')).toBeNull()
})

it('requests the numeric keyboard only for account IDs', () => {
  const panel = createPlayersPanel(vi.fn(), () => true)
  const id = panel.querySelector<HTMLButtonElement>('[data-action="admin-lookup-id"]')
  const name = panel.querySelector<HTMLButtonElement>('[data-action="admin-lookup-name"]')
  const field = panel.querySelector('input')
  if (!id || !name || !field) throw new Error('Missing player lookup')
  expect(field.enterKeyHint).toBe('search')
  id.click()
  expect(id.getAttribute('aria-pressed')).toBe('true')
  expect(field.inputMode).toBe('numeric')
  name.click()
  expect(name.getAttribute('aria-pressed')).toBe('true')
  expect(field.inputMode).toBe('text')
})
