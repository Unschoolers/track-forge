// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import type { AdminCupCalendar } from '@/domain/race/adminCupCalendar'
import { createCupCalendarPanel } from '@/ui/admin/cupCalendarPanel'

const week = WEEKLY_CUP_START + 14
function calendar(): AdminCupCalendar {
  return { currentWeek: week, slots: Array.from({ length: 8 }, (_, index) => {
    const snapshot = weeklyCup(week + index * 7)
    return { admission: index === 0 ? 'locked' : 'automatic',
      configuration: { schemaVersion: 1, source: index === 0 ? 'published' : 'bundled',
        revision: 'a'.repeat(64), snapshot: index === 1 ? { ...snapshot, car: weeklyCup(week).car,
          title: 'Same car Cup', reward: weeklyCup(week).reward, podiumReward: weeklyCup(week).podiumReward } : snapshot } }
  }) }
}

it('shows the locked current event, warns about repeated cars and selects an upcoming draft date', async () => {
  const select = vi.fn()
  const panel = createCupCalendarPanel(async () => calendar(), () => true, select)
  await panel.refresh()
  const cards = panel.element.querySelectorAll('.admin-calendar-slot')
  expect(cards).toHaveLength(8)
  expect(cards[0]?.textContent).toContain('Results locked')
  expect(cards[0]?.querySelector('button')).toBeNull()
  expect(cards[1]?.textContent).toContain('Same featured car as the previous week')
  cards[1]?.querySelector('button')?.click()
  expect(select).toHaveBeenCalledWith(new Date((week + 7) * 86400000).toISOString().slice(0, 10))
  expect(panel.element.querySelector('[data-action="admin-cup-publish"]')).toBeNull()
})

it('clears stale data and displays a failed refresh explicitly', async () => {
  const request = vi.fn(async () => calendar())
  const panel = createCupCalendarPanel(request, () => true, vi.fn())
  await panel.refresh()
  request.mockRejectedValueOnce(new Error('Calendar unavailable'))
  await panel.refresh()
  expect(panel.element.querySelectorAll('.admin-calendar-slot')).toHaveLength(0)
  expect(panel.element.textContent).toContain('Calendar unavailable')
})
