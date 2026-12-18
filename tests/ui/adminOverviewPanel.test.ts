// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createAdminOverviewPanel, cupSpotlight, overviewMetrics, overviewTools, reportShortcut } from '@/ui/admin/overviewPanel'

describe('admin overview panel', () => {
  it('provides a shortcut for each supplied destination', () => {
    const open = vi.fn()
    const destinations = [
      { id: 'moderation', label: 'Moderation', description: 'Review reports.' },
      { id: 'lab', label: 'Feature Lab', description: 'Preview features.' },
      { id: 'future', label: 'Future workspace', description: 'More tools.' },
    ]
    const panel = createAdminOverviewPanel(destinations, open)

    expect(panel.querySelectorAll('.admin-overview-card')).toHaveLength(3)
    panel.querySelector<HTMLButtonElement>('[data-action="admin-overview-future"]')?.click()
    expect(open).toHaveBeenCalledWith('future')
    expect(panel.getAttribute('aria-labelledby')).toBe('admin-overview-title')
  })
})

it('rolls the upcoming Cup into the current slot at Monday UTC and distinguishes missing timings', () => {
  const boundary = Date.parse('2026-12-14T00:00:00Z')
  const before = overviewMetrics(boundary - 1, 124.6)
  const after = overviewMetrics(boundary, undefined)
  expect(before[0]?.value).toBe('125 ms')
  expect(after[0]?.value).toBe('—')
  expect(before[2]?.label).toContain('2026-12-14 UTC')
  expect(after[1]?.value).toBe(before[2]?.value)
  expect(after[2]?.label).toContain('2026-12-21 UTC')
})

it('keeps the current Cup artwork and private studio shortcut tied to the same schedule', () => {
  const open = vi.fn()
  const metrics = overviewMetrics(Date.parse('2026-12-14T00:00:00Z'), 65)
  const spotlight = cupSpotlight(metrics, open)
  expect(spotlight?.querySelector('h2')?.textContent).toBe(metrics[1]?.label)
  expect(spotlight?.querySelector('img')?.src).toContain(`startup-${metrics[1]?.value}`)
  expect(spotlight?.textContent).toContain(metrics[2]?.label)
  spotlight?.querySelector('button')?.click()
  expect(open).toHaveBeenCalledOnce()
  expect(cupSpotlight(metrics.slice(0, 1), open)).toBeUndefined()
})

it('routes quick actions without writing data and distinguishes an empty review queue', () => {
  const open = vi.fn()
  const tools = overviewTools(open)
  for (const button of tools.querySelectorAll('button')) button.click()
  expect(open.mock.calls.flat()).toEqual(['players', 'races', 'market', 'announcements', 'lab'])
  expect(reportShortcut({ total: 3, needsReview: 0 }, open).textContent).toContain('No reports to review')
  const reports = reportShortcut({ total: 3, needsReview: 1 }, open)
  expect(reports.textContent).toContain('1 report to review')
  reports.click()
  expect(open).toHaveBeenLastCalledWith('moderation')
})
