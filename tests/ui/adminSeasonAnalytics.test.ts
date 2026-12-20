// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createDataAnalytics } from '@/ui/admin/dataAnalytics'
import { FORGE_PASS } from '@/domain/progression/winterEdition'

const season = { report: 'season', seasonId: FORGE_PASS.id, caughtUpAt: FORGE_PASS.startsAt,
  levels: Array.from({ length: 21 }, (_, index) => Number([0, 3, 20].includes(index))),
  cupLevels: 2, dailyLevels: 21, cupDrivers: 1 }
const metrics = { schemaVersion: 1, status: 'available', from: '2026-12-25', to: '2026-12-26',
  evidence: ['Authentication', 'Reward reconciliation'].map(operation => ({ operation, observed: 4, estimated: 4,
    failures: 1, estimatedFailures: 1, latencySamples: 4, lastSeen: '2026-12-26' })) }
const choose = (panel: HTMLElement) => panel.querySelector<HTMLButtonElement>('[data-action="analytics-season"]')?.click()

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
  expect(panel.textContent).not.toContain('Authentication')
  expect(panel.querySelector('[data-action="analytics-refresh"]')?.closest('[hidden]')).toBeNull()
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
