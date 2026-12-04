import { expect, it } from 'vitest'
import { compileWeeklyEvents, WEEKLY_EVENTS, WEEKLY_CUP_START, type WeeklyEventDefinition } from '@/domain/race/weeklyEvents'
import { weeklyCup } from '@/domain/race/cupLeaderboard'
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
    const week = Date.parse(event.date + 'T00:00:00Z') / 86_400_000
    expect(weeklyCup(week).title).toBe(event.title)
    expect(weeklyCup(week).car).toBe(featuredPaintCar(week))
    for (const id of event.trackIds) {
      const track = tracks.get(id)
      if (!track) throw new Error('Missing event course: ' + id)
      const { path } = geometry.get(track)
      expect(validateTrack(track, path.totalLength, path).ready, id).toBe(true)
    }
  }
  expect(weeklyCup(WEEKLY_CUP_START).extraReward).toBeUndefined()
})
