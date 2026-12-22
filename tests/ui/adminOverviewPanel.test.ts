// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createAdminOverviewPanel, queueResponse, overviewTools, reportShortcut } from '@/ui/admin/overviewPanel'

describe('admin overview panel', () => {
  it('provides a shortcut for each supplied destination', () => {
    const open = vi.fn()
    const destinations = [
      { id: 'moderation', label: 'Moderation', description: 'Review reports.' },
      { id: 'content', label: 'Content Studio', description: 'Author content.' },
      { id: 'future', label: 'Future workspace', description: 'More tools.' },
    ]
    const panel = createAdminOverviewPanel(destinations, open)

    expect(panel.querySelectorAll('.admin-overview-card')).toHaveLength(3)
    panel.querySelector<HTMLButtonElement>('[data-action="admin-overview-future"]')?.click()
    expect(open).toHaveBeenCalledWith('future')
    expect(panel.getAttribute('aria-labelledby')).toBe('admin-overview-title')
  })
})

it('distinguishes missing queue timing from a zero response', () => {
  expect(queueResponse(124.6)).toBe('125 ms')
  expect(queueResponse(0)).toBe('0 ms')
  expect(queueResponse(undefined)).toBe('—')
})

it('routes quick actions without writing data and distinguishes an empty review queue', () => {
  const open = vi.fn()
  const tools = overviewTools(open)
  for (const button of tools.querySelectorAll('button')) button.click()
  expect(open.mock.calls.flat()).toEqual(['players', 'races', 'market', 'announcements', 'content', 'seasons', 'shop'])
  expect(reportShortcut({ total: 3, needsReview: 0 }, open).textContent).toContain('No reports to review')
  const reports = reportShortcut({ total: 3, needsReview: 1 }, open)
  expect(reports.textContent).toContain('1 report to review')
  reports.click()
  expect(open).toHaveBeenLastCalledWith('moderation')
})
