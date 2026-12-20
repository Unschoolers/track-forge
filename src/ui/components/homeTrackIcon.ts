import type { AppSnapshot } from '@/application/appState'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { createTrackOutline } from './trackSummary'

/** The button already has a flag. Add an outline only for a resolved course. */
export function createHomeTrackIcon(state: AppSnapshot, geometry?: Pick<TrackGeometryService, 'get'>): SVGSVGElement | undefined {
  const id = state.raceAgainTrackId
  const track = id && (state.tracks.find(candidate => candidate.id === id) ??
    OFFICIAL_COURSES.find(course => course.track.id === id)?.track)
  if (!track || !geometry) return undefined

  const { path } = geometry.get(track)
  if (path.points.length < 2 || path.points.some(point => !Number.isFinite(point.x) || !Number.isFinite(point.y))) return undefined

  const svg = createTrackOutline(path)
  svg.classList.add('home-track-icon')
  return svg
}
