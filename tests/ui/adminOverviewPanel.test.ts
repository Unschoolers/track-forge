// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createAdminOverviewPanel, queueResponse, overviewTools } from '@/ui/admin/overviewPanel'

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

it('offers four direct shortcuts and opens the action picker separately', () => {
  const open = vi.fn()
  const edit = vi.fn()
  const tools = overviewTools(open, edit)
  for (const button of tools.querySelectorAll('button')) button.click()
  expect(open.mock.calls.flat()).toEqual(['find-player', 'calendar', 'market-search', 'notifications'])
  expect(edit).toHaveBeenCalledOnce()
})
