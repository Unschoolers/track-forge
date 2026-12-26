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
  const studio = createSeasonWorkspace(client(), read, open, vi.fn(), async () => ({ items: [], windows: [] }))
  await studio.refresh()
  const rows = studio.element.querySelectorAll<HTMLButtonElement>('.admin-season-week')
  expect([...rows].map(row => Number(row.dataset.week))).toEqual(SEASON_CHAMPIONSHIP.weeks)
  expect(studio.element.querySelector('ol[aria-label="Season Cup weeks"]')?.children).toHaveLength(4)
  const banner = requireFixture(studio.element.querySelector('.admin-season-banner'))
  expect(banner.querySelector('h2')?.textContent).toBe(FORGE_PASS.title)
  expect(banner.textContent).toContain('Best 3 of 4 Cups count · 20 pass levels')
  const current = requireFixture(rows[0])
  const dates = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
  expect(current.textContent).toContain(`Week 1 · ${dates.formatRange(FORGE_PASS.startsAt, FORGE_PASS.startsAt + 7 * 86400000)}`)
  expect(current.textContent).toContain('Current race')
  expect(current.textContent).toContain('Live')
  expect(current.getAttribute('aria-current')).toBe('true')
  expect(current.querySelectorAll('img')).toHaveLength(1)
  expect(current.querySelector('img')?.getAttribute('alt')).toBe('')
  const next = requireFixture(rows[1])
  expect(next.textContent).toContain('Unpublished')
  expect(next.hasAttribute('aria-current')).toBe(false)
  next.click()
  expect(open).toHaveBeenCalledExactlyOnceWith(SEASON_CHAMPIONSHIP.weeks[1])
  studio.dispose()
})

it('keeps past weeks separate and ignores late reads after refresh, simulation and disposal', async () => {
  const first = pendingCalendar()
  const read = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(calendar(SEASON_CHAMPIONSHIP.weeks[1]))
  const studio = createSeasonWorkspace(client(), read, vi.fn(), vi.fn(), async () => ({ items: [], windows: [] }))
  const slow = studio.refresh()
  await studio.refresh()
  first.resolve(calendar())
  await slow
  expect(studio.element.querySelector('.admin-season-missing')?.textContent).toContain('Week 1 · Past Cup')
  expect(studio.element.querySelectorAll('.admin-season-week')).toHaveLength(3)
  const pending = pendingCalendar()
  read.mockReturnValueOnce(pending.promise)
  const previous = studio.refresh()
  requireFixture(studio.element.querySelector<HTMLButtonElement>('[data-action="admin-season-view-2"]')).click()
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

it('keeps editing separate from simulated rewards and retains the rehearsal between tabs', async () => {
  const api = client()
  const read = vi.spyOn(api.framing, 'read').mockResolvedValue({ revision: 2, cards: {} })
  const publish = vi.spyOn(api.framing, 'publish')
  const background = vi.spyOn(api.framing, 'publishBackground')
  const schedule = vi.fn(async () => calendar())
  const studio = createSeasonWorkspace(api, schedule, vi.fn(), vi.fn(), async () => ({ items: [], windows: [] }))
  const root = studio.element
  document.body.append(root)
  const button = (id: string) => requireFixture(root.querySelector<HTMLButtonElement>(`[data-action="${id}"]`))
  const active = () => root.querySelector('[aria-pressed="true"]')?.textContent
  await studio.refresh()
  expect(active()).toBe('Cup schedule')
  expect(read).not.toHaveBeenCalled()
  button('admin-season-view-2').click()
  expect(active()).toBe('Simulator')
  button('season-complete-cup').click()
  requireFixture(root.querySelector<HTMLInputElement>('input[value="Regular"]')).click()
  requireFixture(root.querySelector<HTMLInputElement>('input[value="Rewards"]')).click()
  const preview = requireFixture(root.querySelector<HTMLElement>('.season-studio'))
  expect(preview.querySelector('[data-action="season-background"], [data-action^="season-edit-"]')).toBeNull()
  expect(button('season-reward-1-free').dataset.earned).toBe('true')
  button('admin-season-view-1').click()
  expect(active()).toBe('Editor')
  expect(preview.closest<HTMLElement>(".season-simulation")?.hidden).toBe(true)
  const editor = requireFixture(root.querySelector<HTMLElement>('.season-editor'))
  expect(editor.closest<HTMLElement>(".season-author")?.hidden).toBe(false)
  expect(editor.querySelectorAll('[data-reward=card]')).toHaveLength(8)
  expect(editor.querySelector('[data-earned], [data-action="season-reset"]')).toBeNull()
  expect(editor.contains(button('season-background'))).toBe(true)
  expect(button('season-edit-4-founder').textContent).toContain('Level 4 · Advanced')
  await studio.refresh()
  expect(schedule).toHaveBeenCalledOnce()
  button('admin-season-view-2').click()
  expect(editor.closest<HTMLElement>(".season-author")?.hidden).toBe(true)
  expect(preview.closest<HTMLElement>(".season-simulation")?.hidden).toBe(false)
  expect(preview.querySelector('input[value="Regular"]:checked')).toBeTruthy()
  expect(button('open-forge-pass').textContent).toContain('1/20')
  expect(button('season-reward-1-free').dataset.earned).toBe('true')
  expect(publish).not.toHaveBeenCalled()
  expect(background).not.toHaveBeenCalled()
  studio.dispose()
  root.remove()
})
