import type { AppSnapshot } from '@/application/appState'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { createHomeHeroIcon } from './homeNavigationIcon'
import { createTrackOutline } from './trackSummary'

/** A decorative outline of the resolved rematch course, or the generic race flag. */
export function createHomeTrackIcon(state: AppSnapshot, geometry?: Pick<TrackGeometryService, 'get'>): SVGSVGElement {
  const id = state.raceAgainTrackId
  const track = id && (state.tracks.find(candidate => candidate.id === id) ??
    OFFICIAL_COURSES.find(course => course.track.id === id)?.track)
  if (!track || !geometry) return raceFlag()

  const { path } = geometry.get(track)
  if (path.points.length < 2 || path.points.some(point => !Number.isFinite(point.x) || !Number.isFinite(point.y))) return raceFlag()

  const svg = createTrackOutline(path)
  svg.classList.add('home-track-icon', 'home-track-map')
  svg.setAttribute('color', '#fff')
  return svg
}

function raceFlag(): SVGSVGElement {
  const svg = createHomeHeroIcon('race')
  svg.classList.remove('home-hero-icon')
  svg.classList.add('home-track-icon', 'home-track-map')
  return svg
}
