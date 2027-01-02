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
  expect(open).toHaveBeenCalledWith('cup-drafts')
})

it('adds first syncs to the home activity summary using the existing request', async () => {
  const panel = overviewInsights(async route => {
    if (route === 'analytics') return { caveat: 'Active profiles', lastDay: { count: 3, newPlayers: 2 },
      windows: [7, 30, 90].map(days => ({ days, count: 4, newPlayers: 2 })) }
    if (route === 'health') return { status: 'ok', checkedAt: 123 }
    return { items: [] }
  }, vi.fn())
  await vi.waitFor(() => expect(panel.textContent).toContain('2 new · 3 active in 24h'))
})
