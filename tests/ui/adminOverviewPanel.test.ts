// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createAdminOverviewPanel } from '@/ui/admin/overviewPanel'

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
