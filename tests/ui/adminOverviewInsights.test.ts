// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { overviewInsights } from '@/ui/admin/overviewInsights'

it('isolates failed activity and preserves health, private draft and navigation', async () => {
  const open = vi.fn()
  const panel = overviewInsights(async route => {
    if (route === 'analytics') throw new Error('Activity offline')
    if (route === 'health') return { status: 'ok', checkedAt: 123 }
    return { items: [] }
  }, open)
  await vi.waitFor(() => expect(panel.textContent).toContain('Activity offline'))
  expect(panel.textContent).toContain('API reachable')
  expect(panel.textContent).toContain('No upcoming private draft.')
  panel.querySelector<HTMLButtonElement>('[data-action="admin-overview-draft"]')?.click()
  expect(open).toHaveBeenCalledWith('cups')
})
