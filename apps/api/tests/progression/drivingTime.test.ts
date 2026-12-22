import { expect, it } from 'vitest'
import { decodeDrivingMinutes, decodeDrivingTime, DRIVING_MINUTE_MS, mergeDrivingTime } from '../../src/progression/drivingTime.js'

const DAY = 86_400_000
const midnight = Date.UTC(2026, 11, 22)
const minute = Math.floor(midnight / DRIVING_MINUTE_MS)

it('accepts only unique minutes in the current eleven-minute window', () => {
  expect(decodeDrivingMinutes({ minutes: [{ minute, ms: 60_000 }, { minute: minute - 10, ms: 1 }] }, midnight))
    .toEqual([{ minute, ms: 60_000 }, { minute: minute - 10, ms: 1 }])
  for (const minutes of [
    [], [{ minute: minute + 1, ms: 1 }], [{ minute: minute - 11, ms: 1 }],
    [{ minute, ms: 0 }], [{ minute, ms: 60_001 }], [{ minute, ms: 1.5 }],
    [{ minute, ms: 1 }, { minute, ms: 2 }], [{ minute, ms: 1, userId: 'other' }],
  ]) expect(() => decodeDrivingMinutes({ minutes }, midnight)).toThrow()
  expect(() => decodeDrivingMinutes({ minutes: [{ minute, ms: 1 }], userId: 'other' }, midnight)).toThrow()
})

it('merges overlapping and reordered devices by minute maximum across UTC midnight', () => {
  const now = midnight + 30_000
  const first = mergeDrivingTime('123', null, [{ minute: minute - 1, ms: 30_000 }, { minute, ms: 10_000 }], now)
  const second = mergeDrivingTime('123', first, [
    { minute, ms: 8000 }, { minute: minute - 1, ms: 45_000 },
  ], now)
  expect(second.days).toEqual([{ day: midnight / DAY - 1, ms: 45_000 }, { day: midnight / DAY, ms: 10_000 }])
  expect(second.minutes).toEqual([{ minute: minute - 1, ms: 45_000 }, { minute, ms: 10_000 }])
  expect(mergeDrivingTime('123', second, [{ minute, ms: 10_000 }], now)).toEqual(second)
  expect(decodeDrivingTime(second, '123', now)).toEqual(second)
})

it('prunes old days and minute buffers after a long absence without losing retained days', () => {
  const old = mergeDrivingTime('123', null, [{ minute, ms: 1000 }], midnight)
  const now = midnight + 30 * DAY
  const current = Math.floor(now / DRIVING_MINUTE_MS)
  const next = mergeDrivingTime('123', decodeDrivingTime(old, '123', now), [{ minute: current, ms: 2000 }], now)
  expect(next.days).toEqual([{ day: midnight / DAY, ms: 1000 }, { day: now / DAY, ms: 2000 }])
  expect(next.minutes).toEqual([{ minute: current, ms: 2000 }])
  const later = now + DAY
  const pruned = mergeDrivingTime('123', decodeDrivingTime(next, '123', later), [{ minute: Math.floor(later / DRIVING_MINUTE_MS), ms: 1 }], later)
  expect(pruned.days.map(day => day.day)).toEqual([now / DAY, later / DAY])
})

it('rejects malformed or mismatched stored records without inventing totals', () => {
  const valid = mergeDrivingTime('123', null, [{ minute, ms: 1000 }], midnight)
  for (const value of [
    { ...valid, userId: '456' }, { ...valid, days: [] },
    { ...valid, minutes: [...valid.minutes, ...valid.minutes] },
    { ...valid, days: [{ day: midnight / DAY, ms: DAY + 1 }] },
    { ...valid, minutes: [{ minute: minute + 1, ms: 1 }] },
  ]) expect(() => decodeDrivingTime(value, '123', midnight)).toThrow()
})
