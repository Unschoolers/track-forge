import { normalizeRouteKind, type DriftRules, type Track } from '../model'
import { driftAppearance } from '../race/driftAppearance'
import { driftDraftTrack, type Layout } from '../race/driftLayouts'
import { layoutIssue } from '../editor/driftDrawing'
import { MAX_ROAD_CONTROLS } from './roadSplitLimits'

/** Track and editor circuits carry a terminal control. The Drift simulation closes its own loop. */
export function driftControls(points: Track['points'], route: Track['routeKind']) {
  const first = points[0]
  const end = points.at(-1)
  if (route !== 'circuit' || !first || !end || points.length < 2) return points
  return first.x === end.x && first.y === end.y ? points.slice(0, -1) : points
}

type Road = Pick<Track, 'points' | 'routeKind'> & Parameters<typeof driftAppearance>[0]

export function layoutFromRoad(road: Road, rules: DriftRules): Layout {
  return { ...driftAppearance(road), ...rules, routeKind: normalizeRouteKind(road.routeKind),
    points: driftControls(road.points, road.routeKind) }
}

export function matchesDriftLayout(track: Track, layout: Layout): boolean {
  if (!track.drift || track.routeKind !== layout.routeKind || track.drift.seconds !== layout.seconds || track.drift.laps !== layout.laps) return false
  const points = driftControls(track.points, track.routeKind)
  return points.length === layout.points.length && points.every(({ x, y }, index) => {
    const expected = layout.points[index]
    return expected?.x === x && expected.y === y
  })
}

export function driftRoadIssue(road: Road, rules: DriftRules): string | undefined {
  if (road.points.length > MAX_ROAD_CONTROLS) {
    return `Drift courses can have at most ${MAX_ROAD_CONTROLS.toLocaleString('en-US')} road controls. Remove points before saving or sharing.`
  }
  const layout = layoutFromRoad(road, rules)
  if (layout.routeKind === 'circuit' && layout.points.length >= 3 && layout.points === road.points) {
    return 'Close the circuit to make it race ready'
  }
  return layoutIssue(layout)
}

/** Convert a practice layout or a legacy course once, keeping the original gate as the start. */
export function trackFromDriftLayout(layout: Layout, name: string): Track {
  const { seconds, laps, points, routeKind } = layout
  const first = points[0]
  const closed = routeKind === 'circuit' && first ? [...points, first] : points
  return { ...driftDraftTrack({ ...layout, points: closed }, name), drift: { seconds, laps }, autoCheckpoints: false }
}
