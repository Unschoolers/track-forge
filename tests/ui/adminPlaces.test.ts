// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { AdminPlaces } from '@/ui/admin/adminPlaces'
import { createIncidentFeed, type IncidentFilters } from '@/ui/admin/operations/incidentFeed'

it('restores per-tool scroll, starts shortcuts at the top and drops positions on sign-out', () => {
  const content = document.createElement('main')
  const places = new AdminPlaces(content)
  content.scrollTop = 132
  places.leave('races')
  expect(content.scrollTop).toBe(0)
  content.scrollTop = 64
  places.leave('players')
  places.restore('races', content)
  expect(content.scrollTop).toBe(132)
  places.leave('races')
  places.forget('races')
  places.restore('races', content)
  expect(content.scrollTop).toBe(0)
  places.reset()
  places.restore('players', content)
  expect(content.scrollTop).toBe(0)
})

it('retains the selected incident filters when returning to a freshly queried panel', async () => {
  const filters: IncidentFilters = { service: 'rewards', window: '24h', severity: 'degraded', review: 'checked' }
  const read = vi.fn().mockResolvedValue({ schemaVersion: 1, window: '24h', status: 'unavailable' })
  const mount = () => createIncidentFeed(read, () => true, undefined, undefined, { filters, track: vi.fn() })
  const panel = mount()
  expect(read).toHaveBeenCalledWith(filters)
  expect(panel.querySelector<HTMLDetailsElement>('.admin-incident-filter-disclosure')?.open).toBe(true)
  expect(panel.querySelector('.admin-incident-filter-disclosure > summary')?.textContent).toBe('Filters · Checked history · Rewards & Cup · Degraded')
  await vi.waitFor(() => expect(panel.querySelector('select')?.disabled).toBe(false))
  panel.querySelector<HTMLButtonElement>('[data-action="admin-incidents-7d"]')?.click()
  mount()
  expect(read).toHaveBeenLastCalledWith({ window: '7d', service: 'rewards', severity: 'degraded', review: 'checked' })
})
