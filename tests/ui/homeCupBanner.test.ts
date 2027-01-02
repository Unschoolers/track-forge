// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import type { AdminCupCalendar } from '@/domain/race/adminCupCalendar'
import { createHomeCupBanner } from '@/ui/admin/homeCupBanner'
import { requireFixture } from '../fixtures/requireFixture'

function calendar(): AdminCupCalendar {
  const week = WEEKLY_CUP_START
  return { currentWeek: week, slots: Array.from({ length: 8 }, (_, index) => {
    const snapshot = weeklyCup(week + index * 7)
    return { admission: index ? 'unpublished' : 'open', configuration: {
      schemaVersion: 1, source: 'published', revision: 'a'.repeat(64),
      snapshot: { ...snapshot, title: 'Original' }, displayTitle: 'Custom Cup',
      effectiveWindow: { startsAt: snapshot.startsAt - 3600000, endsAt: snapshot.endsAt },
    } }
  }) }
}

it('uses server titles, navigates weeks and opens the selected Cup', () => {
  const open = vi.fn()
  const data = calendar()
  const banner = createHomeCupBanner(data, open)
  const previous = banner.querySelector<HTMLButtonElement>('[data-action="admin-banner-previous"]')
  const next = banner.querySelector<HTMLButtonElement>('[data-action="admin-banner-next"]')
  expect(previous?.disabled).toBe(true)
  expect(banner.textContent).toContain('Custom Cup')
  next?.click()
  expect(banner.dataset.week).toBe(String(data.currentWeek + 7))
  expect(banner.querySelector('.admin-kicker')?.textContent).toBe('Next Cup · Unpublished')
  banner.querySelector<HTMLButtonElement>('[data-action="admin-banner-studio"]')?.click()
  expect(open).toHaveBeenCalledWith(data.currentWeek + 7)
  for (let i = 0; i < 10; i++) next?.click()
  expect(next?.disabled).toBe(true)
})

it('keeps live, finalizing and frozen Cup states distinct from a locked configuration', () => {
  const data = calendar()
  const current = requireFixture(data.slots[0])
  const next = requireFixture(data.slots[1])
  const later = data.slots.slice(2)
  function banner(closure: 'open' | 'finalizing' | 'frozen') {
    return createHomeCupBanner({ ...data, slots: [
      { ...current, admission: 'locked', verification: { closure, pending: 0 } },
      { ...next, admission: 'automatic' }, ...later,
    ] }, vi.fn())
  }
  const live = banner('open')
  expect(live.querySelector('.admin-kicker')?.textContent).toBe('Current Cup · Live')
  live.querySelector<HTMLButtonElement>('[data-action="admin-banner-next"]')?.click()
  expect(live.querySelector('.admin-kicker')?.textContent).toBe('Next Cup · Automatic forecast')
  expect(banner('finalizing').querySelector('.admin-kicker')?.textContent).toBe('Current Cup · Finalizing')
  expect(banner('frozen').querySelector('.admin-kicker')?.textContent).toBe('Current Cup · Closed')
})

it('restores the selected week when available and ignores unknown weeks', () => {
  const data = calendar()
  expect(createHomeCupBanner(data, vi.fn(), data.currentWeek + 14).dataset.week).toBe(String(data.currentWeek + 14))
  expect(createHomeCupBanner(data, vi.fn(), -1).dataset.week).toBe(String(data.currentWeek))
})

it('supports horizontal swipes without reacting to vertical scrolling', () => {
  const banner = createHomeCupBanner(calendar(), vi.fn())
  const content = banner.querySelector('.admin-banner-content')
  function touch(type: string, x: number, y: number) {
    const event = new Event(type)
    Object.defineProperty(event, type === 'touchstart' ? 'touches' : 'changedTouches', { value: [{ clientX: x, clientY: y }] })
    content?.dispatchEvent(event)
  }
  touch('touchstart', 200, 20)
  touch('touchend', 180, 180)
  expect(banner.dataset.week).toBe(String(WEEKLY_CUP_START))
  touch('touchstart', 200, 20)
  touch('touchend', 80, 25)
  expect(banner.dataset.week).toBe(String(WEEKLY_CUP_START + 7))
})

it('loads only selected custom previews on demand and uses the frozen order and revision', async () => {
  const data = calendar()
  const slot = data.slots[0]
  if (!slot) throw new Error('Missing Cup')
  const id = `official-event-${'c'.repeat(64)}`
  slot.configuration.snapshot.trackIds = [id, 'official-harbor-grid']
  const preview = { environmentId: 'grass', closed: true, points: [{ x: 0, y: 0 }, { x: 10, y: 5 }, { x: 12, y: 30 }] }
  const read = vi.fn().mockResolvedValue({ items: [{ id, name: 'Frozen course', preview }] })
  const banner = createHomeCupBanner(data, vi.fn(), undefined, read)
  expect(read).not.toHaveBeenCalled()
  banner.querySelector<HTMLElement>('.admin-banner-details summary')?.click()
  await vi.waitFor(() => expect(banner.querySelectorAll('.track-preview')).toHaveLength(2))
  expect(read).toHaveBeenCalledWith({ action: 'course-previews', week: data.currentWeek, revision: slot.configuration.revision })
  expect(banner.querySelector('.admin-banner-route')?.textContent).toBe('Frozen course')
})
