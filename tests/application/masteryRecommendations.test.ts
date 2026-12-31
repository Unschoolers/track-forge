import { requireFixture } from '../fixtures/requireFixture'
import { expect, it, vi } from 'vitest'
import { MasteryRecommendations } from '@/application/progression/masteryRecommendations'
import { courseIdentity } from '@/application/race/raceRecords'
import { raceSetupFromSelection } from '@/application/race/trackSelectionPolicy'
import type { Preferences } from '@/application/ports/storage'
import { CAR_IDS, asTrackId, type Track } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import type { TrackMastery } from '@/domain/progression/driverXp'

vi.mock('@/domain/track/trackValidation', () => ({ validateTrack: () => ({ ready: true }) }))

const preferences: Preferences = { car: 'blue', difficulty: 'normal', audioEnabled: true, hapticsEnabled: true,
  dynamicZoomEnabled: true, comfortCameraEnabled: true }
function track(index: number): Track {
  const base = createStarterTrack(asTrackId(`career-test-${index}`), index)
  return { ...base, name: `Track ${index}`, points: base.points.map(point => ({ ...point, x: point.x * (3 + index / 100) })) }
}
const complete: TrackMastery = { winningCars: CAR_IDS, hardWin: true, cleanFinish: true, beatPersonalGhost: true }
const get = vi.fn((course: Pick<Track, 'points'>) => ({
  path: { totalLength: course.points[0]?.x === track(99).points[0]?.x ? 2999 : 4000 },
}) as ReturnType<TrackGeometryService['get']>)

it('excludes Drift courses from ordinary mastery totals even on long routes', () => {
  const projection = new MasteryRecommendations({ get }, () => [])
  const progress = { totalXp: 0, mastery: {} }
  const before = projection.project(progress, [], preferences)
  const course = { ...track(1), drift: { laps: 3, seconds: 90 } }
  expect(projection.project(progress, [course], preferences)).toEqual(before)
})

it('counts distinct eligible courses and recommends only ten closest unfinished tracks', () => {
  const library = Array.from({ length: 125 }, (_, index) => track(index))
  const completed = requireFixture(library[0])
  const near = requireFixture(library[1])
  const ghost = requireFixture(library[2])
  const partial = requireFixture(library[3])
  const short = requireFixture(library[99])
  const projection = new MasteryRecommendations({ get }, () => [{ car: 'red', laps: 3 }])
  const mastery = {
    [courseIdentity(completed)]: complete,
    [courseIdentity(near)]: { ...complete, winningCars: CAR_IDS.filter(car => car !== 'yellow') },
    [courseIdentity(ghost)]: { ...complete, beatPersonalGhost: false },
    [courseIdentity(partial)]: { ...complete, winningCars: ['blue'] as const },
  }
  const result = projection.project({ totalXp: 3500, mastery }, [...library, { ...near, id: asTrackId('copy') }], preferences)
  expect(result.mastered).toBe(1)
  expect(result.recommendations).toHaveLength(10)
  expect(result.recommendations.some(entry => entry.track.id === completed.id || entry.track.id === short.id)).toBe(false)
  const byId = (id: Track['id']) => result.recommendations.find(entry => entry.track.id === id)
  expect(byId(asTrackId('copy'))).toMatchObject({ stars: 4, bonus: 750, setup: { car: 'yellow', raceMode: 'normal' } })
  expect(byId(ghost.id)).toMatchObject({ stars: 4, goal: 'Beat your personal ghost', setup: { car: 'red', raceMode: 'ghost', raceLaps: 3 } })
  expect(byId(partial.id)).toMatchObject({ bonus: 0 })
  const repeat = projection.project({ totalXp: 3500, mastery }, library, preferences)
  expect(repeat.total).toBe(result.total)
  const updated = projection.project({ totalXp: 4250, mastery: { ...mastery, [courseIdentity(near)]: complete } }, library, preferences)
  expect(updated.mastered).toBe(2)
  expect(updated.recommendations).toHaveLength(10)
  expect(updated.recommendations.some(entry => entry.track.id === near.id)).toBe(false)
})

it('suggests creating a personal ghost before attempting to beat it', () => {
  const course = track(1)
  const projection = new MasteryRecommendations({ get }, () => [])
  const overview = projection.project({ totalXp: 3500, mastery: { [courseIdentity(course)]: { ...complete, beatPersonalGhost: false } } }, [course], preferences)
  expect(overview.recommendations[0]).toMatchObject({ action: 'Set ghost', bonus: 0, setup: { raceMode: 'normal' } })
})

it('returns from race preparation directly to the Career Mastery tab', () => {
  const origin = { type: 'career', owner: 'player', tab: 'mastery' } as const
  expect(raceSetupFromSelection(origin)).toEqual({ type: 'race-setup', returnTo: origin })
})
