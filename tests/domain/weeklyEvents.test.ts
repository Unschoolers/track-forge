import { expect, it } from 'vitest'
import { compileWeeklyEvents, WEEKLY_EVENTS, WEEKLY_CUP_START, type WeeklyEventDefinition } from '@/domain/race/weeklyEvents'
import { CUP_BOARDS, defaultWeeklyCup, weeklyCup } from '@/domain/race/cupLeaderboard'
import { featuredPaintCar } from '@/domain/progression/carPaint'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { validateTrack } from '@/domain/track/trackValidation'

const special: WeeklyEventDefinition = {
  date: '2027-01-11', id: 'test-special', kind: 'special', title: 'Test Special', car: 'green',
  trackIds: ['official-harbor-grid', 'official-canyon-run', 'official-greenway'],
}
const futureWeek = Date.UTC(2027, 0, 11) / 86_400_000

it('inserts any number of special weeks without consuming the standard car rotation', () => {
  const baseline = compileWeeklyEvents(WEEKLY_EVENTS)
  const calendar = compileWeeklyEvents([...WEEKLY_EVENTS, special])
  expect(calendar.featuredCar(futureWeek)).toBe('green')
  expect(calendar.featuredCar(futureWeek + 7)).toBe(baseline.featuredCar(futureWeek))
  expect(calendar.featuredCar(futureWeek + 14)).toBe(baseline.featuredCar(futureWeek + 7))
  expect(calendar.featuredCar(futureWeek - 7)).toBe(baseline.featuredCar(futureWeek - 7))
  const standard = compileWeeklyEvents([...WEEKLY_EVENTS, { ...special, kind: 'standard' }])
  expect(standard.featuredCar(futureWeek + 7)).toBe(baseline.featuredCar(futureWeek + 7))
})

it('rejects ambiguous dates, duplicate events, invalid lineups and wrong-car rewards', () => {
  expect(() => compileWeeklyEvents([{ ...special, date: '2027-01-12' }])).toThrow('Monday UTC')
  expect(() => compileWeeklyEvents([special, { ...special, id: 'other' }])).toThrow('duplicate')
  expect(() => compileWeeklyEvents([special, { ...special, date: '2027-01-18' }])).toThrow('duplicate')
  expect(() => compileWeeklyEvents([{ ...special, trackIds: ['official-a', 'official-a', 'official-b'] }])).toThrow('three distinct')
  expect(() => compileWeeklyEvents([{ ...special, extraReward: { skinId: 'yellow:vintage', topRank: 3 } }])).toThrow('reward')
})

it('validates every configured event against the immutable race-ready course catalog', () => {
  const geometry = new TrackGeometryService()
  const tracks = new Map(OFFICIAL_COURSES.map(entry => [String(entry.track.id), entry.track]))
  expect(tracks.size).toBe(OFFICIAL_COURSES.length)
  for (const event of WEEKLY_EVENTS) {
    const week = Date.parse(`${event.date}T00:00:00Z`) / 86_400_000
    expect(weeklyCup(week).title).toBe(event.title)
    expect(weeklyCup(week).car).toBe(featuredPaintCar(week))
    for (const id of event.trackIds) {
      const track = tracks.get(id)
      if (!track) throw new Error(`Missing event course: ${id}`)
      const { path } = geometry.get(track)
      expect(validateTrack(track, path.totalLength, path).ready, id).toBe(true)
    }
  }
  expect(weeklyCup(WEEKLY_CUP_START).extraReward).toBeUndefined()
})

it('keeps the forecast car and rotates three fixed-board tracks without carrying event prizes', () => {
  const vintage = WEEKLY_CUP_START + 7
  const standard = defaultWeeklyCup(vintage)
  expect(weeklyCup(vintage).extraReward).toBeDefined()
  expect(standard).toMatchObject({ car: weeklyCup(vintage).car, special: null, title: 'Weekly World Cup' })
  expect(standard.extraReward).toBeUndefined()
  expect(standard.roundSettings).toBeUndefined()
  const pool = new Set(Object.values(CUP_BOARDS).flat())
  const seen = new Set<string>()
  for (let slot = 0; slot < pool.size; slot++) {
    const cup = defaultWeeklyCup(20822 + slot * 7)
    expect(new Set(cup.trackIds).size).toBe(3)
    expect(cup.car).toBe(featuredPaintCar(cup.week))
    for (const id of cup.trackIds) seen.add(id)
  }
  expect(seen).toEqual(pool)
})
