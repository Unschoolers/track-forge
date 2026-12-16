import { describe, expect, it, vi } from 'vitest'
import { WeeklyCupMenuCache, sameWeeklyCup } from '@/application/race/weeklyCupMenuCache'
import { weeklyCup } from '@/domain/race/cupLeaderboard'
import type { WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'

const now = Date.UTC(2026, 11, 14)
const configuration: WeeklyCupConfiguration = {
  schemaVersion: 1, source: 'published', revision: 'a'.repeat(64),
  snapshot: weeklyCup(now / 86400000),
}

function storageFixture() {
  const values = new Map<string, string>()
  const storage = {
    get: (key: string) => values.get(key) ?? null,
    set: (key: string, value: string) => { values.set(key, value); return true },
    remove: vi.fn((key: string) => { values.delete(key); return true }),
  }
  return { values, storage, cache: new WeeklyCupMenuCache(storage) }
}

describe('Weekly Cup menu cache', () => {
  it('restores the validated manifest across launches and physically removes it at rollover', () => {
    const { values, storage, cache } = storageFixture()
    cache.write('player', configuration)
    const restarted = new WeeklyCupMenuCache(storage)
    expect(restarted.read('player', now)).toEqual(configuration)
    expect(restarted.read('player', configuration.snapshot.endsAt)).toBeUndefined()
    expect(storage.remove).toHaveBeenCalledOnce()
    expect(values.size).toBe(0)
  })

  it('honors an administrator-adjusted early closing time', () => {
    const { cache, values } = storageFixture()
    const earlyEnd = now + 86400000
    const adjusted: WeeklyCupConfiguration = { ...configuration, calendarAdjusted: true,
      effectiveWindow: { startsAt: now, endsAt: earlyEnd } }
    cache.write('player', adjusted)
    expect(cache.read('player', earlyEnd - 1)).toEqual(adjusted)
    expect(cache.read('player', earlyEnd)).toBeUndefined()
    expect(values.size).toBe(0)
  })

  it('discards another account’s manifest instead of sharing the cache', () => {
    const { cache, values } = storageFixture()
    cache.write('player', configuration)
    expect(cache.read('other', now)).toBeUndefined()
    expect(values.size).toBe(0)
  })

  it('distinguishes a different revision and a different week from presentation-only updates', () => {
    expect(sameWeeklyCup(configuration, { ...configuration, displayTitle: 'Renamed Cup' })).toBe(true)
    expect(sameWeeklyCup(configuration, { ...configuration, revision: 'b'.repeat(64) })).toBe(false)
    expect(sameWeeklyCup(configuration, { ...configuration, snapshot: weeklyCup(configuration.snapshot.week + 7) })).toBe(false)
  })
})
