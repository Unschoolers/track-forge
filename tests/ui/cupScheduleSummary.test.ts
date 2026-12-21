// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { weeklyCup } from '@/domain/race/cupLeaderboard'
import { decodeAdminCupCalendar, type AdminCupCalendar } from '@/domain/race/adminCupCalendar'
import { createDraftSchedule } from '@/ui/admin/cupDraftSchedule'
import { cupScheduleSummary, seasonWeekLabel } from '@/ui/admin/cupScheduleSummary'
import { requireFixture } from '../fixtures/requireFixture'

function calendar(): AdminCupCalendar {
  const week = 20864
  return { currentWeek: week, slots: Array.from({ length: 8 }, (_, index) => {
    const snapshot = weeklyCup(week + index * 7)
    return { admission: 'unpublished', configuration: { schemaVersion: 1 as const, source: 'bundled' as const,
      revision: 'a'.repeat(64), snapshot }, ...(index === 1 ? { season: { title: 'Spring', week: 2, total: 4 } } : {}) }
  }) }
}

it('decodes and validates the optional published season labels', () => {
  const data = calendar()
  expect(decodeAdminCupCalendar(data)?.slots[1]?.season).toEqual({ title: 'Spring', week: 2, total: 4 })
  for (const season of [{ title: '', week: 1, total: 4 }, { title: 'Spring', week: 5, total: 4 },
    { title: 'Spring', week: 0, total: 4 }]) {
    const slots = data.slots.map((slot, index) => index === 1 ? { ...slot, season } : slot)
    expect(decodeAdminCupCalendar({ ...data, slots })).toBeUndefined()
  }
})

it('shows published labels in Cup and draft views and local position in the season editor', () => {
  const data = calendar()
  const slot = requireFixture(data.slots[1])
  const art = document.createElement('span')
  expect(seasonWeekLabel(slot.configuration.snapshot.week, undefined, slot.season)).toBe('Spring · Week 2 of 4')
  expect(cupScheduleSummary(slot, false, art, id => id, 'cup').textContent).toContain('Spring · Week 2 of 4')
  expect(cupScheduleSummary(slot, false, art, id => id, { week: 3 }).textContent).toContain('Week 3 · ')
  const panel = document.createElement('div')
  const schedule = createDraftSchedule(panel)
  const date = new Date(slot.configuration.snapshot.startsAt).toISOString().slice(0, 10)
  const note = schedule.hint(date)
  panel.append(note)
  schedule.sync(data)
  expect(note.textContent).toContain('Spring · Week 2 of 4')
})
