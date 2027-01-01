import { street, type Layout } from '../race/driftLayouts'
import { courseIdentity } from './courseIdentity'
import { trackFromDriftLayout } from './driftTrack'

/** Same identity across copies, lighting, weather, paint, car and tuning. */
export function driftMasteryCourse(layout: Layout): string {
  return courseIdentity(trackFromDriftLayout({
    routeKind: layout.routeKind, laps: layout.laps, seconds: layout.seconds,
    points: street(layout.points),
  }, 'Drift'))
}
