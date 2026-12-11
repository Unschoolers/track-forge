// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createAnalyticsPanel } from '@/ui/admin/analyticsPanel'

it('renders the three approximate player activity windows', async () => {
  const request = vi.fn().mockResolvedValue({ windows: [{ days: 7, count: 4 }, { days: 30, count: 12 }, { days: 90, count: 26 }], caveat: 'Approximate activity.' })
  const panel = createAnalyticsPanel(request, () => true)
  await Promise.resolve(); await Promise.resolve()
  expect(request).toHaveBeenCalledOnce()
  expect(panel.textContent).toContain('4')
  expect(panel.textContent).toContain('Active players · 30 days')
  expect(panel.textContent).toContain('Approximate activity.')
})

it('does not render stale requests after the tab changes', async () => {
  let resolve!: (value: unknown) => void
  const request = vi.fn(() => new Promise<unknown>(done => { resolve = done }))
  const panel = createAnalyticsPanel(request, () => false)
  resolve({ windows: [{ days: 7, count: 1 }, { days: 30, count: 1 }, { days: 90, count: 1 }], caveat: 'Approximate.' })
  await Promise.resolve(); await Promise.resolve()
  expect(panel.textContent).toContain('Loading activity')
  expect(panel.querySelectorAll('.admin-metric')).toHaveLength(0)
})
