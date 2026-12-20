// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createDataAnalytics } from '@/ui/admin/dataAnalytics'
import { createPaintInventory } from '@/domain/progression/carPaint'

const economy = { report: 'economy', caughtUpAt: Date.now(), spent: 8, convertedIn: 1, convertedOut: 10,
  sources: { 'quest-reward': 9, 'driver-level-reward': 0, 'live-event-reward': 0, 'inbox-gift': 1 },
  granted: { ...createPaintInventory(), rose: 1, red: 9 },
  trend: Array.from({ length: 7 }, (_, index) => ({ date: `2026-12-${12 + index}`, count: index === 0 ? 10 : 0 })) }

it('renders weighted color shares and an inspectable trend, then requests the selected window', async () => {
  const read = vi.fn().mockResolvedValue(economy)
  const panel = createDataAnalytics(read, () => true)
  await Promise.resolve()
  expect(panel.querySelector('.data-row')?.textContent).toContain('90.0%')
  const slider = panel.querySelector<HTMLInputElement>('input[type=range]')
  if (!slider) throw new Error('Missing daily trend control')
  slider.value = '0'
  slider.dispatchEvent(new Event('input'))
  expect(panel.querySelector('output')?.textContent).toContain('2026-12-12 · 10')
  panel.querySelector<HTMLButtonElement>('[data-action=analytics-30]')?.click()
  expect(read).toHaveBeenLastCalledWith(expect.stringContaining('report=economy&days=30'))
})

it('ignores a late economy response and exposes gameplay coverage', async () => {
  let resolve!: (data: unknown) => void
  const pending = new Promise<unknown>(done => { resolve = done })
  const read = vi.fn().mockReturnValueOnce(pending).mockResolvedValue({
    report: 'activity', caughtUpAt: Date.now(), trend: economy.trend, legacy: 8, winOnly: 1, builds: 3,
    finishes: 10, unknownCar: 1, byCar: { blue: 9, green: 0, red: 0, yellow: 0 },
  })
  const panel = createDataAnalytics(read, () => true)
  panel.querySelector<HTMLButtonElement>('[data-action=analytics-activity]')?.click()
  resolve(economy)
  await Promise.resolve()
  expect(panel.textContent).toContain('8 older reports')
  expect(panel.textContent).toContain('Unknown')
  expect(panel.textContent).not.toContain('Paint distribution')
})

it('shows sync state and can recover from an unavailable report', async () => {
  const read = vi.fn().mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValue({ ...economy, caughtUpAt: null })
  const panel = createDataAnalytics(read, () => true)
  await Promise.resolve()
  expect(panel.textContent).toContain('Unavailable')
  panel.querySelector<HTMLButtonElement>('[data-action=analytics-refresh]')?.click()
  await Promise.resolve()
  expect(panel.textContent).toContain('Waiting for the first sync')
})

it('does not present unknown historical activity as zero finishes or an empty chart', async () => {
  const read = vi.fn().mockResolvedValue({ report: 'activity', caughtUpAt: Date.now(),
    trend: economy.trend.map(({ date }) => ({ date, count: 0 })), legacy: 615, winOnly: 0, builds: 0,
    finishes: 0, unknownCar: 0, byCar: { blue: 0, green: 0, red: 0, yellow: 0 } })
  const panel = createDataAnalytics(read, () => true)
  panel.querySelector<HTMLButtonElement>('[data-action=analytics-activity]')?.click()
  await Promise.resolve()
  expect(panel.querySelector('.data-metrics strong')?.textContent).toBe('—')
  expect(panel.querySelector('.data-trend')).toBeNull()
  expect(panel.textContent).toContain('615 older reports remain unclassified')
})

it('opens Cup analytics without date filters and reports round coverage', async () => {
  const cup = { week: 20815, startsAt: 1, endsAt: 1000, frozen: false, participants: 12, finishers: 6,
    repeatPlayers: 3, completionIntents: 6, meanRaceMs: 8765, meanElapsedMs: null, timedAttempts: 0, meanRepeatElapsedMs: null, repeatTimingPlayers: 0,
    rounds: [{ issued: 12, verified: 10, abandoned: 1, unfinished: 0 }] }
  const read = vi.fn().mockResolvedValueOnce(economy).mockResolvedValueOnce({
    report: 'cup', caughtUpAt: Date.now(), current: cup, previous: null, returningPlayers: null, limited: true,
  })
  const panel = createDataAnalytics(read, () => true)
  const cupTab = panel.querySelector<HTMLButtonElement>('[data-action=analytics-cup]')
  cupTab?.click()
  await Promise.resolve()
  expect(cupTab?.getAttribute('aria-pressed')).toBe('true')
  expect(read).toHaveBeenLastCalledWith('analytics?report=cup')
  expect(panel.querySelector('.data-filters .data-tabs')?.hasAttribute('hidden')).toBe(true)
  expect(panel.querySelector('.data-end')?.hasAttribute('hidden')).toBe(true)
  expect(panel.querySelector('[data-action=analytics-refresh]')?.closest('[hidden]')).toBeNull()
  expect(panel.querySelector('table caption')?.textContent).toBe('Round sessions and outcomes')
  expect(panel.textContent).toContain('Official starters')
  expect(panel.textContent).toContain('Provisional')
  expect(panel.textContent).toContain('incomplete totals are withheld')
})
