// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createDataAnalytics } from '@/ui/admin/dataAnalytics'
import { FORGE_PASS } from '@/domain/progression/winterEdition'

const season = { report: 'season', seasonId: FORGE_PASS.id, caughtUpAt: FORGE_PASS.startsAt,
  levels: Array.from({ length: 21 }, (_, index) => Number([0, 3, 20].includes(index))),
  cupLevels: 2, dailyLevels: 21, cupDrivers: 1, cupDailyLevels: 1 }
const metrics = { schemaVersion: 1, status: 'available', from: '2026-12-25', to: '2026-12-26',
  evidence: ['Authentication', 'Reward reconciliation'].map(operation => ({ operation, observed: 4, estimated: 4,
    failures: 1, estimatedFailures: 1, latencySamples: 4, lastSeen: '2026-12-26' })) }
const choose = (panel: HTMLElement) => panel.querySelector<HTMLButtonElement>('[data-action="analytics-season"]')?.click()
function metric(panel: HTMLElement, label: string) {
  return Array.from(panel.querySelectorAll('.admin-metric'))
    .find(node => node.querySelector('span.admin-muted')?.textContent === label)?.querySelector('strong')?.textContent
}

it('shows exact pass levels, completion and only observed reward failures separately', async () => {
  const read = vi.fn().mockResolvedValue(season)
  const services = vi.fn().mockResolvedValue(metrics)
  const panel = createDataAnalytics(read, () => true, services)
  expect(services).not.toHaveBeenCalled()
  choose(panel)
  await vi.waitFor(() => expect(panel.textContent).toContain('1 of 4 observed'))
  expect(read).toHaveBeenLastCalledWith('analytics?report=season')
  expect(panel.textContent).toContain('33.3%')
  expect(panel.textContent).toContain('Level 20')
  expect(panel.textContent).toContain('Cup levels')
  expect(metric(panel, 'Cup share of earned levels')).toBe('8.7%')
  expect(metric(panel, 'Mean level of enrolled players')).toBe('7.7')
  expect(metric(panel, 'With Cup credits')).toBe('1.0')
  expect(metric(panel, 'Without Cup credits')).toBe('10.0')
  expect(panel.textContent).toContain('Group sizes · 1 with Cup credits · 2 without.')
  expect(panel.textContent).toContain('Pass milestones')
  expect(panel.textContent).toContain('1 at level 0 · 0 within 3 levels of finishing.')
  expect(panel.textContent).toContain('Earned levels by source')
  const milestones = panel.querySelector('.data-comparison')
  expect(Array.from(milestones?.querySelectorAll(':scope > .data-row') ?? [], row => row.textContent)).toEqual([
    'Level 1+2 / 366.7%', 'Level 10+1 / 333.3%', 'Level 20+1 / 333.3%',
  ])
  expect(panel.textContent).not.toContain('Authentication')
  expect(panel.querySelector('[data-action="analytics-refresh"]')?.closest('[hidden]')).toBeNull()
})

it('distinguishes zero enrolled players from a measured zero share', async () => {
  const empty = { ...season, levels: season.levels.map(() => 0), cupLevels: 0, dailyLevels: 0, cupDrivers: 0, cupDailyLevels: 0 }
  const panel = createDataAnalytics(vi.fn().mockResolvedValue(empty), () => true)
  choose(panel)
  await vi.waitFor(() => expect(metric(panel, 'Enrolled')).toBe('0'))
  expect(metric(panel, 'Cup share of earned levels')).toBe('—')
  expect(metric(panel, 'Mean level of enrolled players')).toBe('—')
  expect(panel.textContent).toContain('No enrolled players.')
})

it('keeps legacy cohort data and missing groups distinct from measured zero daily progress', async () => {
  const read = vi.fn().mockResolvedValueOnce({}).mockResolvedValueOnce({ ...season, cupDailyLevels: undefined })
    .mockResolvedValueOnce({ ...season, cupLevels: 0, dailyLevels: 23, cupDrivers: 0, cupDailyLevels: 0 })
    .mockResolvedValueOnce({ ...season, levels: Array.from({ length: 21 }, (_, i) => Number([0, 2].includes(i))),
      cupLevels: 2, dailyLevels: 0, cupDrivers: 1, cupDailyLevels: 0 })
  const panel = createDataAnalytics(read, () => true)
  choose(panel)
  await vi.waitFor(() => expect(panel.textContent).toContain('next season sync'))
  choose(panel)
  await vi.waitFor(() => expect(panel.textContent).toContain('both groups'))
  expect(metric(panel, 'With Cup credits')).toBeUndefined()
  choose(panel)
  await vi.waitFor(() => expect(metric(panel, 'With Cup credits')).toBe('0.0'))
  expect(metric(panel, 'Without Cup credits')).toBe('0.0')
})

it('rejects impossible cohort totals rather than showing a misleading comparison', async () => {
  const panel = createDataAnalytics(vi.fn().mockResolvedValue({ ...season, cupDailyLevels: 22 }), () => true)
  choose(panel)
  await vi.waitFor(() => expect(panel.textContent).toContain('Invalid season cohort totals'))
})

it('keeps unknown snapshots and monitoring distinct from zero and rejects impossible totals', async () => {
  const read = vi.fn().mockResolvedValueOnce({}).mockResolvedValueOnce({ ...season, caughtUpAt: null })
    .mockResolvedValueOnce({ ...season, dailyLevels: 30 })
  const panel = createDataAnalytics(read, () => true, async () => ({ status: 'unavailable' }))
  choose(panel)
  await vi.waitFor(() => expect(panel.textContent).toContain('first season sync'))
  expect(panel.textContent).not.toContain('0%')
  expect(panel.querySelector('.data-metrics')).toBeNull()
  choose(panel)
  await vi.waitFor(() => expect(panel.textContent).toContain('Invalid season'))
})
