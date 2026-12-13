// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { createMarketPanel } from '@/ui/admin/marketPanel'

afterEach(() => { document.body.replaceChildren() })

it('lists metadata and fetches inspection only when expanded', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce({ items: [{ trackId: 'id', revision: 'rev', name: 'Harbor', author: 'Driver', publishedAt: 1, score: 2, hidden: false }] })
    .mockResolvedValueOnce({ name: 'Harbor', author: 'Driver', content: '{"track":true}' })
  const root = createMarketPanel(request, () => true)
  document.body.append(root)
  await vi.waitFor(() => expect(root.textContent).toContain('Harbor'))
  expect(request).toHaveBeenCalledWith({ action: 'list', q: '' })
  expect(request).toHaveBeenCalledTimes(1)
  const disclosure = root.querySelector('details')!
  disclosure.querySelector('summary')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  await vi.waitFor(() => expect(root.textContent).toContain('{"track":true}'))
  expect(request).toHaveBeenLastCalledWith({ action: 'inspect', trackId: 'id', revision: 'rev' })
})

it('ignores results after the admin view is no longer current', async () => {
  let resolve!: (value: unknown) => void
  const request = vi.fn(() => new Promise(resolveRequest => { resolve = resolveRequest }))
  const current = vi.fn(() => false)
  const root = createMarketPanel(request, current)
  resolve({ items: [{ trackId: 'id', revision: 'rev', name: 'Stale', author: 'Driver', publishedAt: 1, score: 0, hidden: false }] })
  await Promise.resolve()
  expect(root.textContent).not.toContain('Stale')
})

it('allows retry after inspection and preview failures', async () => {
  const preview = vi.fn().mockRejectedValueOnce(new Error('Preview failed.')).mockResolvedValue(undefined)
  const request = vi.fn()
    .mockResolvedValueOnce({ items: [{ trackId: 'id', revision: 'rev', name: 'Harbor', author: 'Driver', publishedAt: 1, score: 2, hidden: false }] })
    .mockRejectedValueOnce(new Error('Inspection failed.'))
    .mockResolvedValueOnce({ name: 'Harbor', author: 'Driver', content: '{"track":true}' })
    .mockResolvedValueOnce({ name: 'Harbor', author: 'Driver', content: '{"track":true}' })
  const root = createMarketPanel(request, () => true, preview)
  document.body.append(root)
  await vi.waitFor(() => expect(root.textContent).toContain('Harbor'))
  const disclosure = root.querySelector('details')!
  disclosure.querySelector('summary')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  await vi.waitFor(() => expect(root.textContent).toContain('Inspection failed.'))
  root.querySelector<HTMLButtonElement>('[data-action="admin-market-inspect-retry"]')?.click()
  await vi.waitFor(() => expect(root.textContent).toContain('Preview failed.'))
  root.querySelector<HTMLButtonElement>('[data-action="admin-market-inspect-retry"]')?.click()
  await vi.waitFor(() => expect(preview).toHaveBeenCalledTimes(2))
  expect(request).toHaveBeenCalledTimes(4)
})

it('retains the query and current page while detached and refreshes that page', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce({ items: [] })
    .mockResolvedValueOnce({ items: [], cursor: 'next-2' })
    .mockResolvedValue({ items: [{ name: 'Harbor 2', author: 'A', publishedAt: 1, score: 0 }] })
  const root = createMarketPanel(request, () => true)
  document.body.append(root)
  const search = root.querySelector('input')
  if (!search) throw new Error('Missing search field')
  search.value = 'harbor'
  root.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }))
  await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="admin-market-next"]')?.disabled).toBe(false))
  root.querySelector<HTMLButtonElement>('[data-action="admin-market-next"]')?.click()
  await vi.waitFor(() => expect(root.textContent).toContain('Harbor 2'))
  await root.refresh()
  expect(request).toHaveBeenLastCalledWith({ action: 'list', q: 'harbor', cursor: 'next-2' })
  expect(root.querySelector<HTMLButtonElement>('[data-action="admin-market-previous"]')?.disabled).toBe(false)
  root.querySelector<HTMLButtonElement>('[data-action="admin-market-previous"]')?.click()
  await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="admin-market-previous"]')?.disabled).toBe(true))
  root.remove()
  document.body.append(root)
  expect(search.value).toBe('harbor')
  expect(request).toHaveBeenCalledTimes(5)
  await root.refresh()
  expect(request).toHaveBeenLastCalledWith({ action: 'list', q: 'harbor' })
})

it('clears a search and preserves the displayed page when a page request fails', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce({ items: [{ trackId: 'secret-id', revision: 'r1', name: 'Harbor', author: 'Driver', publishedAt: 1, score: 7, hidden: false }], cursor: 'next' })
    .mockRejectedValueOnce(new Error('Page unavailable.'))
    .mockResolvedValueOnce({ items: [] })
  const root = createMarketPanel(request, () => true)
  document.body.append(root)
  await vi.waitFor(() => expect(root.textContent).toContain('Harbor'))
  expect(root.textContent).not.toContain('secret-id')
  root.querySelector<HTMLInputElement>('.admin-market-search')!.value = 'harbor'
  root.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }))
  await vi.waitFor(() => expect(root.textContent).toContain('Page unavailable.'))
  expect(root.textContent).toContain('Harbor')
  expect(request).toHaveBeenNthCalledWith(2, { action: 'list', q: 'harbor' })
  root.querySelector<HTMLButtonElement>('[data-action="admin-market-search-clear"]')?.click()
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(3))
  expect(request).toHaveBeenLastCalledWith({ action: 'list', q: '' })
})
