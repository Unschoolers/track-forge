// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import { createHomeSchedule } from '@/ui/admin/homeSchedule'
import { createCupCalendarPanel } from '@/ui/admin/cupCalendarPanel'

function deferred() {
  let resolve!: (value: unknown) => void
  const promise = new Promise<unknown>(done => { resolve = done })
  return { promise, resolve }
}

function calendar(currentWeek: number, title: string) {
  return { currentWeek, slots: Array.from({ length: 8 }, (_, index) => {
    const snapshot = weeklyCup(currentWeek + index * 7)
    const effectiveWindow = { startsAt: snapshot.startsAt - 3600000, endsAt: snapshot.endsAt - 3600000 }
    return { admission: 'open', configuration: { schemaVersion: 1, source: 'published',
      revision: 'b'.repeat(64), displayTitle: index ? 'Next' : title, snapshot, effectiveWindow } }
  }) }
}

afterEach(() => { vi.useRealTimers(); document.body.replaceChildren() })

it('shows the server-selected week, custom title, car and adjusted UTC deadline in both views', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(WEEKLY_CUP_START * 86400000)
  const value = calendar(WEEKLY_CUP_START + 7, 'Midnight Rally')
  const schedule = createHomeSchedule(async () => value, vi.fn(), vi.fn())
  const studio = createCupCalendarPanel(schedule.read, () => true, vi.fn())
  await studio.refresh()
  const current = value.slots[0]?.configuration
  if (!current) throw new Error('Missing test Cup')
  expect(schedule.element.querySelector('h2')?.textContent).toEqual(current.displayTitle)
  expect(schedule.element.querySelector('img')?.src).toContain(`startup-${current.snapshot.car}`)
  const end = new Date(current.effectiveWindow.endsAt).toISOString()
  expect(schedule.element.querySelector('time')?.dateTime).toBe(end)
  expect(studio.element.querySelector('strong')?.textContent).toBe(current.displayTitle)
  expect(studio.element.querySelectorAll('time')[1]?.dateTime).toBe(end)
  schedule.reset()
})

it('ignores slow, superseded or logged-out requests and never falls back to bundled dates', async () => {
  const slow = deferred()
  const pending = deferred()
  const read = vi.fn().mockReturnValueOnce(slow.promise).mockResolvedValueOnce(calendar(WEEKLY_CUP_START, 'Real Cup'))
    .mockResolvedValueOnce({ slots: [] }).mockReturnValueOnce(pending.promise)
  const schedule = createHomeSchedule(read, vi.fn(), vi.fn())
  const first = schedule.refresh()
  await schedule.refresh()
  slow.resolve(calendar(WEEKLY_CUP_START, 'Old Cup'))
  await first
  expect(schedule.element.querySelector('h2')?.textContent).toBe('Real Cup')
  await schedule.refresh()
  expect(schedule.element.querySelector('h2')).toBeNull()
  expect(schedule.element.textContent).toContain('Retry schedule')
  const last = schedule.refresh()
  schedule.reset()
  pending.resolve(calendar(WEEKLY_CUP_START, 'Private'))
  await last
  expect(schedule.element.textContent).toBe('')
})

it('follows the effective end time and preserves a deliberately selected future week', async () => {
  vi.useFakeTimers()
  const week = WEEKLY_CUP_START
  const read = vi.fn().mockResolvedValueOnce(calendar(week, 'First')).mockResolvedValue(calendar(week + 7, 'Advanced'))
  vi.setSystemTime((week + 7) * 86400000 - 3601000)
  const schedule = createHomeSchedule(read, vi.fn(), vi.fn())
  document.body.append(schedule.element)
  await schedule.refresh()
  await vi.advanceTimersByTimeAsync(2000)
  expect(schedule.element.querySelector('h2')?.textContent).toBe('Advanced')
  schedule.element.querySelector<HTMLButtonElement>('[data-action="admin-banner-next"]')?.click()
  await schedule.refresh()
  expect(schedule.element.querySelector('[data-week]')?.getAttribute('data-week')).toBe(String(week + 14))
  schedule.reset()
})
