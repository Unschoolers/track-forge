// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PUSH_NOTIFICATION_EVENT_TYPES } from '@/domain/notifications/pushNotificationContract'
import { winterSeason } from '@/domain/progression/seasonDefinition'
import { WEEKLY_CUP_START, weeklyCup } from '@/domain/race/cupLeaderboard'
import { createEventCalendar } from '@/ui/admin/eventCalendar'
import { requireFixture } from '../fixtures/requireFixture'

const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000
const now = WEEKLY_CUP_START * DAY_MS
const routes = {
  'cup-calendar': cupCalendar(),
  seasons: {
    items: [
      { state: 'published', definition: season('Published season', '577c4375-d29a-4712-8b18-38105beb9140') },
      { state: 'draft', definition: season('Private season', '577c4375-d29a-4712-8b18-38105beb9141') },
    ],
  },
  'shop-config': {
    config: { revision: 2, rate: 5, listings: [
      { car: 'blue', item: 'metallic', published: true, price: 200,
        window: { startsAt: now + 5000, endsAt: now + DAY_MS }, discount: { startsAt: now + 1000, endsAt: now + 10000, price: 100 } },
    ] }, history: [],
  },
  'push-notifications': {
    providerConfigured: true,
    rules: PUSH_NOTIFICATION_EVENT_TYPES.map(type => ({ type, enabled: true, title: 'Race update', body: 'Ready' })),
    recent: [
      { id: 'future-push', type: 'manual', status: 'pending', title: 'Future push', body: 'Ready', occurredAt: now + 4000 },
      { id: 'sent-push', type: 'manual', status: 'sent', title: 'Sent push', body: 'Ready', occurredAt: now - 1000 },
    ],
  },
  arcade: {
    live: [{ kind: 'time-bomb', name: 'Current course', revision: 'a'.repeat(64) }], drafts: [], catalogRevision: null,
    scheduled: [{ kind: 'time-bomb', name: 'Future course', revision: 'b'.repeat(64), startsAt: now + 2000 }],
  },
}

function season(title: string, id: string) {
  return { ...winterSeason, id, title, startsAt: now + 7000, endsAt: now + DAY_MS, revision: 1 }
}

function cupCalendar() {
  const slots = Array.from({ length: 8 }, (_, index) => {
    const snapshot = weeklyCup(WEEKLY_CUP_START + index * 7)
    const effectiveWindow = { startsAt: snapshot.startsAt - HOUR_MS, endsAt: snapshot.endsAt - HOUR_MS }
    const configuration = { schemaVersion: 1, source: 'published', revision: 'b'.repeat(64), displayTitle: index ? 'Next Cup' : 'Current Cup',
      snapshot, effectiveWindow }
    return { admission: 'open', configuration }
  })
  return { currentWeek: WEEKLY_CUP_START, slots }
}

function action(panel: HTMLElement, id: string) {
  return requireFixture(panel.querySelector<HTMLButtonElement>(`[data-action="${id}"]`))
}

function category(panel: HTMLElement, value: string) {
  const select = requireFixture(panel.querySelector('select'))
  select.value = value
  select.dispatchEvent(new Event('change'))
}

beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(now) })
afterEach(() => { vi.restoreAllMocks() })

it('groups authoritative times from all five sources and uses the effective Cup deadline', async () => {
  const request = vi.fn(async (route: keyof typeof routes) => routes[route])
  const open = vi.fn()
  const calendar = createEventCalendar(request, () => true, open)
  await vi.waitFor(() => expect(calendar.querySelector('[data-source="arcade"]')).toBeTruthy())
  expect(calendar.textContent).toContain(new Intl.DateTimeFormat().resolvedOptions().timeZone)
  expect(calendar.textContent).toContain('Published season')
  expect(calendar.textContent).not.toContain('Private season')
  expect(calendar.textContent).not.toContain('Current course')
  expect(calendar.textContent).not.toContain('Sent push')
  const events = Array.from(calendar.querySelectorAll('time'), item => item.dateTime)
  expect(events).toEqual([...events].sort())
  const currentCupClose = requireFixture(routes['cup-calendar'].slots[0]).configuration.effectiveWindow.endsAt
  expect(events).toContain(new Date(currentCupClose).toISOString())
  expect(events).not.toContain(new Date(now + 1000).toISOString())
  expect(request).toHaveBeenCalledTimes(5)
  category(calendar, 'arcade')
  expect(calendar.querySelectorAll('time')).toHaveLength(1)
  action(calendar, 'event-calendar-open-arcade').click()
  expect(open).toHaveBeenCalledWith('arcade')
  category(calendar, 'push')
  action(calendar, 'event-calendar-recent').click()
  expect(calendar.textContent).toContain('Sent push')
  expect(calendar.textContent).toContain('Submitted to provider')
  expect(calendar.textContent).not.toContain('Future push')
})

it('keeps other sources visible and retries only the failed feed', async () => {
  let shopReads = 0
  const request = vi.fn(async (route: keyof typeof routes) => {
    if (route === 'shop-config' && shopReads++ === 0) throw new Error('Temporary error.')
    return routes[route]
  })
  const calendar = createEventCalendar(request, () => true, vi.fn())
  await vi.waitFor(() => expect(calendar.textContent).toContain('Shop calendar unavailable'))
  expect(calendar.textContent).toContain('Future course')
  action(calendar, 'event-calendar-retry-shop').click()
  await vi.waitFor(() => expect(calendar.textContent).toContain('Listing opens'))
  expect(calendar.querySelector('[data-action="event-calendar-retry-shop"]')?.closest('[hidden]')).toBeTruthy()
  expect(request.mock.calls.filter(([route]) => route !== 'shop-config')).toHaveLength(4)
})

it('discards a private response after leaving the calendar', async () => {
  let current = true
  let finish!: (value: typeof routes.arcade) => void
  const arcade = new Promise<typeof routes.arcade>(resolve => { finish = resolve })
  const request = vi.fn(async (route: keyof typeof routes) => route === 'arcade' ? arcade : routes[route])
  const calendar = createEventCalendar(request, () => current, vi.fn())
  current = false
  finish(routes.arcade)
  await arcade
  expect(calendar.querySelector('[data-source="arcade"]')).toBeNull()
})
