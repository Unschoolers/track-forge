import { expect, it } from 'vitest'
import { OFFICIAL_COURSES, OFFICIAL_CIRCUITS, EVENT_COURSES } from '@/domain/track/officialCircuits'
import { weeklyCup, matchesWeeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
const VINTAGE_CUP_WEEK = Date.UTC(2026, 11, 7) / 86_400_000
const VINTAGE_CUP_TRACK_IDS = ['official-vintage-desert-sand', 'official-vintage-rally', 'official-vintage-ghostly']
const VINTAGE_COURSES = VINTAGE_CUP_TRACK_IDS.map(id => {
  const course = EVENT_COURSES.find(entry => entry.track.id === id)
  if (!course) throw new Error('Missing Vintage course: ' + id)
  return course
})
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { validateTrack } from '@/domain/track/trackValidation'
import { createSoloWeeklyCup, cupTrackIds } from '@/application/race/circuitCup'

it('uses exactly the three frozen creator courses for Vintage without changing the normal lineups', () => {
  expect(VINTAGE_COURSES.map(({ track }) => track.id)).toEqual(VINTAGE_CUP_TRACK_IDS)
  expect(weeklyCup(VINTAGE_CUP_WEEK).trackIds).toEqual(VINTAGE_CUP_TRACK_IDS)
  expect(cupTrackIds(createSoloWeeklyCup(VINTAGE_CUP_WEEK))).toEqual(VINTAGE_CUP_TRACK_IDS)
  expect(matchesWeeklyCup(VINTAGE_CUP_WEEK, [...VINTAGE_CUP_TRACK_IDS].reverse())).toBe(false)
  expect(weeklyCup(WEEKLY_CUP_START).trackIds).toEqual(['official-harbor-grid', 'official-canyon-run', 'official-playroom-clover'])
  expect(weeklyCup(VINTAGE_CUP_WEEK + 7).trackIds).toEqual(['official-playroom-clover', 'official-greenway', 'official-rally-finale'])
  expect(OFFICIAL_CIRCUITS).toHaveLength(4)
  expect(OFFICIAL_COURSES.map(({ track }) => track.id)).toEqual(expect.arrayContaining([...VINTAGE_CUP_TRACK_IDS]))
})

it('preserves the authored course revisions, terrain, checkpoints and starting direction', () => {
  const tracks = VINTAGE_COURSES.map(({ track }) => track)
  expect(tracks.map(track => track.name)).toEqual(['Desert sand', 'Rally', 'Ghostly'])
  expect(tracks.map(track => track.points.length)).toEqual([23, 58, 14])
  expect(tracks.map(track => track.terrain.cells.length)).toEqual([124, 7972, 0])
  expect(tracks.map(track => track.recoveryCheckpoints?.length)).toEqual([7, 16, 8])
  expect(tracks.map(track => track.raceRevision)).toEqual([1796352786932, 1794955523695, 1796354339128])
  expect(tracks.map(track => track.start?.reversed)).toEqual([true, false, false])
  expect(tracks.map(track => track.routeKind)).toEqual(['circuit', 'point-to-point', 'circuit'])
  for (const track of tracks) {
    const path = buildRoadPath(track.points, track.terrain, undefined, track.routeKind)
    expect(validateTrack(track, path.totalLength, path).ready, track.name).toBe(true)
    expect(path.closed, track.name).toBe(track.routeKind === 'circuit')
    expect(track.creator?.name).toBe('JulienQC')
  }
})
