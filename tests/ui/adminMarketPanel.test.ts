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
  disclosure.open = true
  disclosure.dispatchEvent(new Event('toggle'))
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
