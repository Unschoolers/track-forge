// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { drivingPanel } from '@/ui/admin/drivingAnalytics'
import { createDataAnalytics } from '@/ui/admin/dataAnalytics'

const day = 86_400_000
const now = Date.UTC(2026, 11, 22, 0, 15)
const report = {
  report: 'driving', caughtUpAt: now, trackingStartedAt: now - 32 * day,
  windows: [
    { days: 1, players: 2, totalMs: 390_000, frequency: [2] },
    { days: 7, players: 4, totalMs: 5_400_000, frequency: [1, 0, 1, 0, 0, 1, 1] },
    { days: 30, players: 10, totalMs: 54_000_000,
      frequency: Array.from({ length: 30 }, (_, index) => Number([1, 2, 3, 4, 7, 8, 15, 22, 29, 30].includes(index + 1))) },
  ],
}

it('averages each complete period over distinct racers and switches daily regulars without refetching', async () => {
  const read = vi.fn().mockResolvedValue(report)
  const panel = drivingPanel(read, () => true)
  await Promise.resolve()
  expect(panel.textContent).toContain('2026-12-21')
  expect([...panel.querySelectorAll('.data-driving-row strong')].map(item => item.textContent))
    .toEqual(['3m 15s', '22m 30s', '1h 30m'])
  expect(panel.textContent).toContain('25.0%')
  expect(panel.textContent).toContain('1 of 4 raced every day')
  const select = panel.querySelector('select')
  if (!select) throw new Error('Missing period control')
  select.value = '30'
  select.dispatchEvent(new Event('change'))
  expect(panel.textContent).toContain('10.0%')
  expect(panel.textContent).toContain('1 of 10 raced every day')
  expect([...panel.querySelectorAll('.data-row strong')].map(node => node.textContent)).toEqual(['1', '2', '2', '1', '1', '2', '1'])
  expect(read).toHaveBeenCalledOnce()
})

it('keeps partial days and empty complete periods distinct from zero percent regulars', async () => {
  const data = { ...report, trackingStartedAt: now - day, windows: [] }
  const partial = drivingPanel(async () => data, () => true)
  const empty = drivingPanel(async () => ({ ...report, trackingStartedAt: now - 8 * day,
    windows: report.windows.slice(0, 2).map(row => ({ ...row, players: 0, totalMs: 0, frequency: Array(row.days).fill(0) })) }), () => true)
  await Promise.resolve()
  expect(partial.textContent).toContain('First full 1-day report due 2026-12-23 UTC')
  expect(partial.querySelector('.data-driving-row')).toBeNull()
  expect(empty.textContent).toContain('No driving recorded')
  expect(empty.textContent).toContain('First full 30-day report')
  expect(empty.textContent).not.toContain('0.0%')
})

it('withholds malformed samples and ignores late responses', async () => {
  const bad = { ...report, windows: report.windows.map(row => ({ ...row, players: 99 })) }
  const panel = drivingPanel(async () => bad, () => true)
  const stale = drivingPanel(async () => report, () => false)
  await vi.waitFor(() => expect(panel.textContent).toContain('Invalid driving report'))
  expect(stale.textContent).toContain('Loading driving time')
  expect(panel.querySelector('.data-driving-row')).toBeNull()
})

it('loads enhanced Players by itself and isolates driving service failures on refresh', async () => {
  const players = { caveat: 'Estimated activity', windows: [7, 30, 90].map(days => ({ days, count: 6, newPlayers: 3 })) }
  const read = vi.fn(async (path: string) => {
    if (path === 'analytics?accounts=1') return players
    if (path === 'analytics?report=driving') throw new Error('Service unavailable.')
    throw new Error('Unexpected route')
  })
  const panel = createDataAnalytics(read, () => true, undefined, 'players')
  await vi.waitFor(() => expect(panel.textContent).toContain('Driving time unavailable.'))
  expect(panel.querySelectorAll('[role=meter]')).toHaveLength(3)
  expect(panel.querySelector('.data-filters')?.hasAttribute('hidden')).toBe(true)
  panel.querySelector<HTMLButtonElement>('[data-action=analytics-refresh]')?.click()
  await vi.waitFor(() => expect(panel.textContent).toContain('Driving time unavailable.'))
  expect(read).toHaveBeenCalledTimes(4)
})
