// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import type { WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import { createCupRoutes } from '@/ui/admin/homeCoursePreviews'
import { createHomeCupBanner } from '@/ui/admin/homeCupBanner'

const id = `official-event-${'c'.repeat(64)}`
const preview = { environmentId: 'grass', closed: true, points: [{ x: 0, y: 0 }, { x: 10, y: 5 }, { x: 12, y: 30 }] }
const snapshot = { ...weeklyCup(WEEKLY_CUP_START), trackIds: [id],
  roundSettings: [{ laps: 3 as const, lighting: 'night' as const, weather: 'snowstorm' as const }] }
const configuration: WeeklyCupConfiguration = { schemaVersion: 1, source: 'published', revision: 'a'.repeat(64), snapshot }

it('loads frozen course previews lazily and shows round settings in order', async () => {
  const request = vi.fn().mockResolvedValue({ items: [{ id, name: 'Frozen course', preview }] })
  const details = createCupRoutes(configuration, request, 'Tracks & rules')
  expect(details.querySelector('summary')?.textContent).toBe('Tracks & rules')
  expect(request).not.toHaveBeenCalled()
  details.querySelector('summary')?.click()
  await vi.waitFor(() => expect(details.querySelector('.admin-banner-route')?.textContent).toContain('3 laps · night · Snowstorm'))
  expect(details.querySelector('.admin-banner-route')?.textContent).toContain('Frozen course')
  expect(request).toHaveBeenCalledExactlyOnceWith({ action: 'course-previews', week: snapshot.week, revision: configuration.revision })
})

it('shows settings for bundled courses without requesting published previews', async () => {
  const bundled = weeklyCup(WEEKLY_CUP_START)
  const request = vi.fn()
  const details = createCupRoutes({ ...configuration, source: 'bundled', snapshot: {
    ...bundled, roundSettings: bundled.trackIds.map(() => ({ laps: 1 as const, lighting: 'day' as const, weather: 'clear' as const })),
  } }, request)
  details.querySelector('summary')?.click()
  await vi.waitFor(() => expect(details.querySelectorAll('.admin-banner-route')).toHaveLength(bundled.trackIds.length))
  expect(details.textContent).toContain('1 lap · day · Clear')
  expect(request).not.toHaveBeenCalled()
})

it('reports a preview failure and retries after reopening', async () => {
  const request = vi.fn().mockRejectedValueOnce(new Error('Preview failed'))
    .mockResolvedValueOnce({ items: [{ id, name: 'Recovered course', preview }] })
  const details = createCupRoutes(configuration, request)
  const summary = details.querySelector('summary')
  summary?.click()
  await vi.waitFor(() => expect(details.textContent).toContain('Preview failed'))
  summary?.click()
  summary?.click()
  await vi.waitFor(() => expect(details.textContent).toContain('Recovered course'))
  expect(request).toHaveBeenCalledTimes(2)
})

it('shows the custom racer name without an unrelated legendary image on Home', () => {
  const racerReward = { id: 'night', label: 'Night Racer', revision: 'b'.repeat(64), avatar: { starterId: 'starter:champion' } }
  const slot = { admission: 'open' as const, configuration, racerReward }
  const banner = createHomeCupBanner({ currentWeek: snapshot.week, slots: [slot, slot] }, vi.fn())
  const reward = banner.querySelector('.admin-banner-reward')
  expect(reward?.textContent).toContain('Night Racer')
  expect(reward?.querySelector('img')).toBeNull()
})
