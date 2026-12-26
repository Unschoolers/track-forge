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
    `${4 / 26 * 100}%`, `${12 / 26 * 100}%`, '100%'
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

const players = {
  caveat: 'Estimates include guest profiles.',
  lastDay: { count: 2, newPlayers: 1, providers: { email: 0, google: 1, guest: 1, unknown: 0 } },
  windows: [
    { days: 30, count: 10, newPlayers: 4, providers: { email: 2, google: 3, guest: 4, unknown: 1 } },
    { days: 7, count: 8, newPlayers: 2, providers: { email: 1, google: 3, guest: 4, unknown: 0 } },
    { days: 90, count: 15, newPlayers: 5, providers: { email: 5, google: 4, guest: 5, unknown: 1 } },
  ],
  launch: { firstDay: { value: 2, total: 3 }, nextDay: { value: 1, total: 2 }, daySeven: { value: 0, total: 0 } },
}

it('shows new players inside the active total and charts only mature race samples', async () => {
  const panel = createAnalyticsPanel(async () => players, () => true)
  await Promise.resolve()
  expect(panel.textContent).toContain('Last 24 hours')
  expect([...panel.querySelectorAll('.data-player-headline .admin-metric')].map(node => node.textContent))
    .toEqual(['2Active players', '1New players'])
  const first = panel.querySelector('.admin-analytics-row')
  expect(first?.textContent).toContain('25.0%')
  expect(first?.querySelector('[role=meter]')?.getAttribute('aria-valuetext')).toContain('2 new')
  expect([...panel.querySelectorAll('.data-player-grid h2')].map(node => node.textContent)).toEqual(['Last 24 hours', 'Active accounts'])
  const disclosures = [...panel.querySelectorAll('details')]
  expect(disclosures.map(node => node.querySelector('summary')?.textContent))
    .toEqual(['How players are counted', 'Who raced after first sync?'])
  expect(disclosures.every(node => !node.open)).toBe(true)
  expect(panel.textContent).toContain('First 24 hours')
  expect([...panel.querySelectorAll('.data-comparison .data-row')].map(row => row.querySelector('.admin-muted')?.textContent))
    .toEqual(['66.7%', '50.0%', '—'])
})

it('switches the account mix without a new read and compares OTP only against registered accounts', async () => {
  const request = vi.fn().mockResolvedValue(players)
  const panel = createAnalyticsPanel(request, () => true)
  await Promise.resolve()
  const select = panel.querySelector('select')
  if (!select) throw new Error('Missing account mix range')
  expect(select.value).toBe('7')
  expect(panel.textContent).toContain('25.0% of registered')
  expect(panel.textContent).not.toContain('Unknown')
  select.value = '30'
  select.dispatchEvent(new Event('change'))
  expect(panel.textContent).toContain('40.0% of registered')
  expect(panel.textContent).toContain('Unknown')
  expect(request).toHaveBeenCalledOnce()
})

it('keeps the activity chart available when account details are unavailable', async () => {
  const windows = players.windows.map(row => ({ ...row, providers: null }))
  const panel = createAnalyticsPanel(async () => ({ ...players, windows }), () => true)
  await Promise.resolve()
  expect(panel.textContent).toContain('Account mix unavailable')
  expect(panel.querySelectorAll('[role=meter]')).toHaveLength(3)
})

it.each([{ newPlayers: 11 }, { providers: { email: 9, google: 9, guest: 9, unknown: 0 } }])(
  'rejects inconsistent activity counts %o', async invalid => {
    const windows = players.windows.map(row => ({ ...row, ...invalid }))
    const panel = createAnalyticsPanel(async () => ({ ...players, windows }), () => true)
    await vi.waitFor(() => expect(panel.querySelector('[role=status]')?.textContent).toContain('Invalid'))
    expect(panel.querySelector('[role=meter]')).toBeNull()
  })
