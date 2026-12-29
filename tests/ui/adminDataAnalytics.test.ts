// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createDataAnalytics } from '@/ui/admin/dataAnalytics'
import { renderCupAnalytics } from '@/ui/admin/cupAnalytics'
import { createPaintInventory } from '@/domain/progression/carPaint'
import { requireFixture } from '../fixtures/requireFixture'

const economy = { report: 'economy', caughtUpAt: Date.now(), spent: 8, convertedIn: 1, convertedOut: 10,
  sources: { 'quest-reward': 9, 'driver-level-reward': 0, 'live-event-reward': 0, 'inbox-gift': 1 },
  granted: { ...createPaintInventory(), rose: 1, red: 9 },
  trend: Array.from({ length: 7 }, (_, index) => ({ date: `2026-12-${12 + index}`, count: index === 0 ? 10 : 0 })) }

function metric(panel: HTMLElement, label: string) {
  const value = Array.from(panel.querySelectorAll('.admin-metric'))
    .find(node => node.querySelector('span.admin-muted')?.textContent === label)?.querySelector('strong')?.textContent
  if (value !== undefined) return value
  return Array.from(panel.querySelectorAll('.data-row'))
    .find(node => node.querySelector('.data-label')?.textContent === label)?.querySelector('.admin-muted')?.textContent
}

it('renders weighted color shares and an inspectable trend, then requests the selected window', async () => {
  const read = vi.fn().mockResolvedValue(economy)
  const panel = createDataAnalytics(read, () => true)
  await Promise.resolve()
  expect(metric(panel, 'Net conversions')).toBe('-9')
  expect(metric(panel, 'Net cans after skins and conversions')).toBe('-7')
  expect(panel.querySelector('.data-row')?.textContent).toContain('90.0%')
  const slider = panel.querySelector<HTMLInputElement>('input[type=range]')
  if (!slider) throw new Error('Missing daily trend control')
  slider.value = '0'
  slider.dispatchEvent(new Event('input'))
  expect(panel.querySelector('output')?.textContent).toContain('2026-12-12 · 10')
  panel.querySelector<HTMLButtonElement>('[data-action=analytics-30]')?.click()
  expect(read).toHaveBeenLastCalledWith(expect.stringContaining('report=economy&days=30'))
})

it('keeps the report picker and tabs in sync and refreshes only the selected report', async () => {
  const cup = { report: 'cup', caughtUpAt: null, current: null, previous: null, returningPlayers: null, limited: false }
  const season = { report: 'season', seasonId: 'winter-legends-2026', caughtUpAt: null,
    cupDrivers: 0, dailyLevels: 0, cupLevels: 0, levels: Array(21).fill(0) }
  const read = vi.fn().mockResolvedValueOnce(economy).mockResolvedValueOnce(cup).mockResolvedValue(season)
  const panel = createDataAnalytics(read, () => true)
  const select = requireFixture(panel.querySelector<HTMLSelectElement>('select[aria-label="Analytics report"]'))
  const action = (name: string) => requireFixture(panel.querySelector<HTMLButtonElement>(`[data-action="analytics-${name}"]`))

  expect(select.value).toBe('economy')
  expect(read).toHaveBeenCalledOnce()
  select.value = 'cup'
  select.dispatchEvent(new Event('change'))
  expect(action('cup').getAttribute('aria-pressed')).toBe('true')
  expect(action('economy').getAttribute('aria-pressed')).toBe('false')
  expect(read).toHaveBeenLastCalledWith('analytics?report=cup')
  expect(panel.querySelector('.data-filters')?.hasAttribute('hidden')).toBe(true)

  action('season').click()
  expect(select.value).toBe('season')
  action('refresh').click()
  await vi.waitFor(() => expect(panel.textContent).toContain('Waiting for the first season sync'))
  expect(read.mock.calls.slice(1)).toEqual([['analytics?report=cup'], ['analytics?report=season'], ['analytics?report=season']])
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
  expect(metric(panel, 'Finishes per UTC day')).toBe('1.4')
  expect(metric(panel, 'Days with recorded finishes')).toBe('1 / 7')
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
  expect(metric(panel, 'Finishes per UTC day')).toBe('—')
  expect(metric(panel, 'Days with recorded finishes')).toBe('—')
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
  expect(metric(panel, 'Finisher rate')).toBe('50.0%')
  expect(metric(panel, 'Repeat starter rate')).toBe('25.0%')
})

it('uses previous starters as the return-rate denominator and leaves empty rates unavailable', async () => {
  const cup = { week: 20815, startsAt: 1, endsAt: 1000, frozen: false, participants: 12, finishers: 6,
    repeatPlayers: 3, completionIntents: 6, meanRaceMs: null, meanElapsedMs: null, timedAttempts: 0,
    meanRepeatElapsedMs: null, repeatTimingPlayers: 0, rounds: [{ issued: 12, verified: 10, abandoned: 1, unfinished: 0 }] }
  const read = vi.fn().mockResolvedValue({ report: 'cup', caughtUpAt: Date.now(), current: cup,
    previous: { ...cup, participants: 8 }, returningPlayers: 4, limited: false })
  const panel = createDataAnalytics(read, () => true)
  panel.querySelector<HTMLButtonElement>('[data-action=analytics-cup]')?.click()
  await Promise.resolve()
  expect(metric(panel, 'Previous starter return rate')).toBe('50.0%')
  read.mockResolvedValue({ report: 'cup', caughtUpAt: Date.now(), current: { ...cup, participants: 0, finishers: 0, repeatPlayers: 0 },
    previous: { ...cup, participants: 0, finishers: 0, repeatPlayers: 0 }, returningPlayers: 0, limited: false })
  panel.querySelector<HTMLButtonElement>('[data-action=analytics-refresh]')?.click()
  await Promise.resolve()
  expect(metric(panel, 'Previous starter return rate')).toBe('—')
  expect(metric(panel, 'Finisher rate')).toBe('—')
})

it('compares finalized Cups, separates runs from players and exposes round outcomes', async () => {
  const cup = { week: 20815, startsAt: 1, endsAt: 1000, frozen: false, participants: 20, finishers: 12,
    repeatPlayers: 5, startedRuns: 30, completedRuns: 18, completionIntents: 12, meanRaceMs: 99_021_000,
    meanElapsedMs: null, timedAttempts: 0, meanRepeatElapsedMs: null, repeatTimingPlayers: 0,
    rounds: [{ issued: 20, verified: 15, abandoned: 2, unfinished: 0 }, { issued: 15, verified: 12, abandoned: 1, unfinished: 0 }] }
  const read = vi.fn().mockResolvedValue({ report: 'cup', caughtUpAt: 1000, current: cup,
    previous: { ...cup, frozen: true, participants: 16, finishers: 8, repeatPlayers: 4 }, returningPlayers: 8, limited: false })
  const panel = createDataAnalytics(read, () => true)
  panel.querySelector<HTMLButtonElement>('[data-action=analytics-cup]')?.click()
  await Promise.resolve()
  expect(panel.textContent).toContain('Attempts per starter · 1.5')
  expect(metric(panel, 'Run completion rate')).toBe('60.0%')
  expect(metric(panel, 'Starters absent from previous Cup')).toBe('12')
  expect(metric(panel, 'Previous starter return rate')).toBe('50.0%')
  expect(panel.textContent).toContain('+4 vs 16 previous')
  expect(panel.textContent).toContain('+10 pp vs 50.0% previous')
  expect(panel.textContent).toContain('Most recorded exits · Round 1: 2 quit, 0 unfinished.')
  expect(panel.querySelectorAll('.data-comparison')).toHaveLength(4)
  expect(metric(panel, 'Mean verified race time')).toBe('27h 30m')
  expect(panel.querySelector('.data-cup-details')?.tagName).toBe('DETAILS')
})

it('withholds run metrics for older snapshots and comparisons for an unfinished previous Cup', async () => {
  const cup = { week: 20815, startsAt: 1, endsAt: 1000, frozen: false, participants: 2, finishers: 1,
    repeatPlayers: 0, completionIntents: 1, meanRaceMs: null, meanElapsedMs: null, timedAttempts: 0,
    meanRepeatElapsedMs: null, repeatTimingPlayers: 0, rounds: [{ issued: 2, verified: 1, abandoned: 0, unfinished: 0 }] }
  const read = vi.fn().mockResolvedValue({ report: 'cup', caughtUpAt: 1000, current: cup,
    previous: cup, returningPlayers: null, limited: false })
  const panel = createDataAnalytics(read, () => true)
  panel.querySelector<HTMLButtonElement>('[data-action=analytics-cup]')?.click()
  await Promise.resolve()
  expect(metric(panel, 'Attempts per starter')).toBeUndefined()
  expect(panel.querySelector('.data-cup-change')).toBeNull()
  expect(panel.textContent).toContain('1 unclassified.')
  expect(panel.textContent).toContain('Unclassified can include pending or withdrawn sessions.')
})

it('rejects impossible completion rates before drawing a Cup chart', async () => {
  const current = { week: 20815, startsAt: 1, endsAt: 1000, frozen: false, participants: 2, finishers: 1,
    startedRuns: 3, completedRuns: 4, repeatPlayers: 1, completionIntents: 1, meanRaceMs: null, meanElapsedMs: null,
    timedAttempts: 0, meanRepeatElapsedMs: null, repeatTimingPlayers: 0, rounds: [{ issued: 2, verified: 1, abandoned: 0, unfinished: 0 }] }
  const read = vi.fn().mockResolvedValue({ report: 'cup', caughtUpAt: 1000, current, previous: null, returningPlayers: null, limited: false })
  const panel = createDataAnalytics(read, () => true, undefined, 'cup')
  await vi.waitFor(() => expect(panel.textContent).toContain('Invalid Cup run totals.'))
  expect(panel.querySelector('.data-comparison')).toBeNull()
})

it.each([{ minutes: 60, delayed: false }, { minutes: 80, delayed: true }])(
  'shows hourly Cup freshness at $minutes minutes', ({ minutes, delayed }) => {
    const panel = renderCupAnalytics({ report: 'cup', caughtUpAt: Date.now() - minutes * 60_000,
      current: null, previous: null, returningPlayers: null, limited: false })
    expect(panel.firstElementChild?.classList.contains('data-warning')).toBe(delayed)
  },
)
