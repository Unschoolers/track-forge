// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createAnalyticsPanel } from '@/ui/admin/analyticsPanel'

it('renders the three approximate player activity windows', async () => {
  const request = vi.fn().mockResolvedValue({ windows: [{ days: 7, count: 4 }, { days: 30, count: 12 }, { days: 90, count: 26 }], caveat: 'Approximate activity.' })
  const panel = createAnalyticsPanel(request, () => true)
  await Promise.resolve(); await Promise.resolve()
  expect(request).toHaveBeenCalledOnce()
  expect(panel.textContent).toContain('4')
  expect(panel.textContent).toContain('30 days')
  expect(panel.textContent).toContain('Approximate activity.')
  const bars = [...panel.querySelectorAll<HTMLElement>('[role="meter"]')]
  expect(bars).toHaveLength(3)
  expect(bars.map(bar => bar.style.getPropertyValue('--activity-fill-percent'))).toEqual([
    (4 / 26 * 100) + '%', (12 / 26 * 100) + '%', '100%'
  ])
  expect(bars.map(bar => bar.getAttribute('aria-valuenow'))).toEqual(['4', '12', '26'])
})

it('keeps zero activity visible with a zero-width bar and a safe shared scale', async () => {
  const request = vi.fn().mockResolvedValue({ windows: [{ days: 7, count: 0 }, { days: 30, count: 0 }, { days: 90, count: 0 }], caveat: 'Approximate activity.' })
  const panel = createAnalyticsPanel(request, () => true)
  await Promise.resolve(); await Promise.resolve()
  const bars = [...panel.querySelectorAll<HTMLElement>('[role="meter"]')]
  expect(bars).toHaveLength(3)
  expect(bars.map(bar => bar.style.getPropertyValue('--activity-fill-percent'))).toEqual(['0%', '0%', '0%'])
  expect(bars.map(bar => bar.getAttribute('aria-valuemax'))).toEqual(['1', '1', '1'])
})

it('does not render stale requests after the tab changes', async () => {
  let resolve!: (value: unknown) => void
  const request = vi.fn(() => new Promise<unknown>(done => { resolve = done }))
  const panel = createAnalyticsPanel(request, () => false)
  resolve({ windows: [{ days: 7, count: 1 }, { days: 30, count: 1 }, { days: 90, count: 1 }], caveat: 'Approximate.' })
  await Promise.resolve(); await Promise.resolve()
  expect(panel.textContent).toContain('Loading activity')
  expect(panel.querySelectorAll('.admin-analytics-row')).toHaveLength(0)
})

it('preserves a visible error when activity cannot be loaded', async () => {
  const panel = createAnalyticsPanel(vi.fn().mockRejectedValue(new Error('Activity service unavailable.')), () => true)
  await Promise.resolve(); await Promise.resolve()
  expect(panel.querySelector('[role="status"]')?.textContent).toBe('Activity service unavailable.')
  expect(panel.querySelectorAll('[role="meter"]')).toHaveLength(0)
})
