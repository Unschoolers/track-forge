// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { FORGE_PASS, SEASON_CHAMPIONSHIP } from '@/domain/progression/winterEdition'
import type { AdminCupCalendar } from '@/domain/race/adminCupCalendar'
import { weeklyCup } from '@/domain/race/cupLeaderboard'
import { createRacerClient } from '@/ui/admin/contentStudio/racerClient'
import { createSeasonWorkspace } from '@/ui/admin/seasonStudio/workspace'
import { createCupDraftPanel } from '@/ui/admin/cupDraftPanel'
import { requireFixture } from '../fixtures/requireFixture'

function calendar(currentWeek = Number(SEASON_CHAMPIONSHIP.weeks[0])): AdminCupCalendar {
  const shift = weeklyCup(SEASON_CHAMPIONSHIP.weeks[0]).startsAt - FORGE_PASS.startsAt
  return { currentWeek, slots: Array.from({ length: 8 }, (_, index) => {
    const snapshot = weeklyCup(currentWeek + index * 7)
    return { admission: index === 0 ? 'locked' : 'unpublished',
      configuration: { schemaVersion: 1, snapshot, source: index === 0 ? 'published' : 'bundled',
        displayTitle: index === 0 ? 'Current race' : 'Forecast race', revision: 'a'.repeat(64),
        effectiveWindow: { startsAt: snapshot.startsAt - shift, endsAt: snapshot.endsAt - shift }, calendarAdjusted: true } }
  }) }
}

function pendingCalendar() {
  let resolve!: (calendar: AdminCupCalendar) => void
  const promise = new Promise<AdminCupCalendar>(done => { resolve = done })
  return { resolve, promise }
}

const client = () => createRacerClient(async () => ({ items: [] }))

it('opens the exact registered Cup from a four-week season, using effective dates and the same forecast status', async () => {
  const open = vi.fn()
  const read = vi.fn(async () => calendar())
  const studio = createSeasonWorkspace(client(), read, open, vi.fn())
  await studio.refresh()
  const rows = studio.element.querySelectorAll<HTMLButtonElement>('.admin-season-week')
  expect([...rows].map(row => Number(row.dataset.week))).toEqual(SEASON_CHAMPIONSHIP.weeks)
  const current = requireFixture(rows[0])
  const dates = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
  expect(current.textContent).toContain(`Week 1 · ${dates.formatRange(FORGE_PASS.startsAt, FORGE_PASS.startsAt + 7 * 86400000)}`)
  expect(current.textContent).toContain('Current race')
  expect(current.textContent).toContain('Live')
  expect(current.querySelectorAll('img')).toHaveLength(2)
  const next = requireFixture(rows[1])
  expect(next.textContent).toContain('Unpublished')
  next.click()
  expect(open).toHaveBeenCalledExactlyOnceWith(SEASON_CHAMPIONSHIP.weeks[1])
  studio.dispose()
})

it('keeps past weeks separate and ignores late reads after refresh, simulation and disposal', async () => {
  const first = pendingCalendar()
  const read = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(calendar(SEASON_CHAMPIONSHIP.weeks[1]))
  const studio = createSeasonWorkspace(client(), read, vi.fn(), vi.fn())
  const slow = studio.refresh()
  await studio.refresh()
  first.resolve(calendar())
  await slow
  expect(studio.element.querySelector('.admin-season-missing')?.textContent).toContain('Week 1 · Past Cup')
  expect(studio.element.querySelectorAll('.admin-season-week')).toHaveLength(3)
  const pending = pendingCalendar()
  read.mockReturnValueOnce(pending.promise)
  const previous = studio.refresh()
  requireFixture(studio.element.querySelector<HTMLButtonElement>('[data-action="admin-season-view-1"]')).click()
  pending.resolve(calendar())
  await previous
  await studio.refresh()
  expect(read).toHaveBeenCalledTimes(3)
  expect(studio.element.querySelector('.admin-season-week')).toBeNull()
  studio.showSchedule()
  const last = studio.refresh()
  studio.dispose()
  await last
  expect(studio.element.childElementCount).toBe(0)
})

it('shows a shifted forecast beside its nominal draft date and clears it when the calendar fails', async () => {
  const data = calendar()
  const target = requireFixture(data.slots[1]).configuration
  const date = new Date(target.snapshot.startsAt).toISOString().slice(0, 10)
  const row = { id: 'c'.repeat(64), definition: { title: 'Private race', id: 'private-race', date, car: 'blue' },
    tracks: ['a', 'b', 'c'].map(name => ({ name, revision: 'd'.repeat(64) })) }
  const read = vi.fn(async () => data)
  const studio = createCupDraftPanel(async () => ({ items: [row] }), () => true, read)
  await studio.refresh()
  const note = requireFixture(studio.element.querySelector('.admin-cup-draft .admin-cup-timing'))
  const window = requireFixture(target.effectiveWindow)
  const local = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  expect(note.textContent).toContain('Winter Legends · Week 2 of 4 · Forecast (local)')
  expect(note.textContent).toContain(local.formatRange(window.startsAt, window.endsAt))
  const form = requireFixture(studio.element.querySelector<HTMLElement>('.admin-cup-composer'))
  form.scrollIntoView = vi.fn()
  requireFixture(studio.element.querySelector<HTMLButtonElement>('[data-action="admin-cup-calendar-draft"]')).click()
  expect(form.querySelector<HTMLInputElement>('input[type=date]')?.value).toBe(date)
  expect(form.querySelector('.admin-cup-timing')?.textContent).toBe(note.textContent)
  read.mockRejectedValueOnce(new Error('Calendar unavailable'))
  await studio.refresh()
  expect(form.querySelector('.admin-cup-timing')?.textContent).toContain('Race dates unavailable')
})
