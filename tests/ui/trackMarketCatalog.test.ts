// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import type { PublicTrackPage } from '@/application/progression/cloudProgress'
import { MarketCatalog } from '@/ui/modals/trackMarketCatalog'

it('preserves cursor history when a next-page request fails and resets it on refresh', async () => {
  const list = vi.fn<() => Promise<PublicTrackPage>>()
    .mockResolvedValueOnce({ items: [], cursor: 'next' })
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce({ items: [] })
    .mockResolvedValueOnce({ items: [], cursor: 'fresh' })
  const catalog = new MarketCatalog(list, () => true, document.createElement('p'))
  await catalog.load()
  expect(list).toHaveBeenLastCalledWith(undefined, 'top', '', { kind: 'all' })
  await expect(catalog.next()).rejects.toThrow('Offline')
  expect(catalog.pageIndex).toBe(0)
  expect(catalog.cursor).toBe('next')
  await expect(catalog.next()).resolves.toBe(true)
  expect(catalog.pageIndex).toBe(1)
  expect(list).toHaveBeenLastCalledWith('next', 'top', '', { kind: 'all' })
  await catalog.refresh()
  expect(catalog.pageIndex).toBe(0)
  expect(catalog.cursor).toBe('fresh')
  expect(list).toHaveBeenLastCalledWith(undefined, 'top', '', { kind: 'all' })
})

it('rejects a page after the account or screen changes without advancing the cursor', async () => {
  let current = true
  const list = vi.fn<() => Promise<PublicTrackPage>>()
    .mockResolvedValueOnce({ items: [], cursor: 'next' })
    .mockImplementationOnce(async () => { current = false; return { items: [], cursor: 'stale' } })
  const status = document.createElement('p')
  const catalog = new MarketCatalog(list, () => current, status)
  await catalog.load()
  expect(list).toHaveBeenLastCalledWith(undefined, 'top', '', { kind: 'all' })
  await expect(catalog.next()).rejects.toThrow('Account or screen changed.')
  expect(catalog.pageIndex).toBe(0)
  expect(catalog.cursor).toBe('next')
  expect(status.textContent).toContain('Tap Next')
})
