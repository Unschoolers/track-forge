// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createRecentPlayers } from '@/ui/admin/recentPlayers'
import { createPlayersPanel } from '@/ui/admin/playersPanel'

it('keeps five unique recent lookups in most-recent order and clears on sign-out', () => {
  const recent = createRecentPlayers()
  const open = vi.fn()
  recent.onOpen(open)
  expect(recent.element.hidden).toBe(true)
  for (let index = 0; index < 6; index++) recent.remember({ mode: 'id', value: String(index) }, `Driver ${index}`)
  recent.remember({ mode: 'id', value: '3' }, 'Driver 3', '/art.png')
  const buttons = recent.element.querySelectorAll('button')
  expect(buttons).toHaveLength(5)
  expect(buttons[0]?.querySelector('img')?.getAttribute('src')).toBe('/art.png')
  buttons[0]?.click()
  expect(open).toHaveBeenCalledWith({ mode: 'id', value: '3' })
  recent.clear()
  expect(recent.element.hidden).toBe(true)
  expect(recent.element.querySelectorAll('button')).toHaveLength(0)
  recent.remember({ mode: 'name', value: 'New' }, 'New')
  recent.element.querySelector('button')?.click()
  expect(open).toHaveBeenCalledTimes(1)
})

it('remembers only successful current lookups and can reopen them in the cached panel', async () => {
  const recent = createRecentPlayers()
  const request = vi.fn().mockResolvedValue({ displayName: 'Driver', progress: {} })
  let current = true
  const panel = createPlayersPanel(request, () => current, undefined, undefined, recent)
  panel.openLookup({ mode: 'id', value: '123' })
  await vi.waitFor(() => expect(recent.element.textContent).toContain('Driver'))
  expect(request).toHaveBeenCalledWith({ mode: 'id', value: '123' })
  request.mockRejectedValueOnce(new Error('Not found'))
  panel.openLookup({ mode: 'name', value: 'Missing' })
  await vi.waitFor(() => expect(panel.textContent).toContain('Not found'))
  current = false
  panel.openLookup({ mode: 'name', value: 'Other' })
  expect(request).toHaveBeenCalledTimes(2)
  expect(recent.element.querySelectorAll('button')).toHaveLength(1)
})

it('hides lookup after success and restores visible errors and the form after a failed reopen', async () => {
  const request = vi.fn().mockResolvedValueOnce({ displayName: 'Driver', id: '123', progress: {} })
    .mockRejectedValueOnce(new Error('Player unavailable'))
  const panel = createPlayersPanel(request, () => true)
  panel.openLookup({ mode: 'id', value: '123' })
  const form = panel.querySelector<HTMLElement>('.admin-player-lookup')
  const status = panel.querySelector<HTMLElement>('[role="status"]')
  await vi.waitFor(() => expect(form?.hidden).toBe(true))
  expect(status?.classList.contains('admin-sr-only')).toBe(true)
  panel.openLookup({ mode: 'name', value: 'Missing' })
  await vi.waitFor(() => expect(status?.textContent).toBe('Player unavailable'))
  expect(form?.hidden).toBe(false)
  expect(status?.classList.contains('admin-sr-only')).toBe(false)
})

it('deduplicates known IDs across lookups without merging unrelated names', () => {
  const recent = createRecentPlayers()
  recent.remember({ mode: 'id', value: '123' }, 'Driver', undefined, '123')
  recent.remember({ mode: 'name', value: 'Driver' }, 'Driver')
  recent.remember({ mode: 'id', value: '123' }, 'Driver', undefined, '123')
  expect(recent.element.querySelectorAll('button')).toHaveLength(2)
})

it('guards a recent profile against name reuse and obtains a fresh gift token', async () => {
  const recent = createRecentPlayers()
  const original = { mode: 'name' as const, value: 'Alex' }
  const binding = 'b'.repeat(64)
  const oldToken = 'a'.repeat(64)
  const freshToken = 'c'.repeat(64)
  const profile = { displayName: 'Alex', progress: {}, binding }
  const request = vi.fn().mockResolvedValueOnce({ ...profile, giftRecipientToken: oldToken })
    .mockResolvedValueOnce({ ...profile, giftRecipientToken: freshToken })
  const gifts = vi.fn().mockResolvedValue({ items: [] })
  const panel = createPlayersPanel(request, () => true, undefined, gifts, recent)
  document.body.append(panel)
  const reopen = vi.fn(panel.openLookup)
  recent.onOpen(reopen)
  panel.openLookup(original)
  await vi.waitFor(() => expect(recent.element.textContent).toContain('Alex'))
  expect(recent.element.outerHTML).not.toContain(oldToken)
  expect(recent.element.outerHTML).not.toContain(binding)
  recent.element.querySelector('button')?.click()
  expect(reopen).toHaveBeenCalledWith({ ...original, binding })
  await vi.waitFor(() => expect(panel.querySelector('[data-action="admin-player-gifts"]')).not.toBeNull())
  panel.querySelector<HTMLButtonElement>('[data-action="admin-player-gifts"]')?.click()
  const history = panel.querySelector<HTMLButtonElement>('[data-action="admin-gift-history"]')
  await vi.waitFor(() => expect(history?.disabled).toBe(false))
  history?.click()
  await vi.waitFor(() => expect(gifts).toHaveBeenCalledWith('gifts?v=2', {
    action: 'history', recipient: { ...original, token: freshToken },
  }))
  panel.remove()
})
