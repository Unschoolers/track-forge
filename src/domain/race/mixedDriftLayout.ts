import type { Track } from '../model'
import { driftAppearance, normalizeDriftAppearance } from './driftAppearance'
import { type Layout, normalizeDriftGeometry } from './driftLayouts'

function mixedDriftPoints(track: Track): Track['points'] {
  const { points, routeKind } = track
  const first = points[0]
  const last = points.at(-1)
  if (!first || !last) throw new Error('Missing Drift course coordinates.')
  if (routeKind === 'circuit' && (first.x !== last.x || first.y !== last.y))
    throw new Error('Unclosed Drift circuit.')
  return routeKind === 'circuit' ? points.slice(0, -1) : points
}

/** Cup track snapshots close circuits explicitly. Drift closes them in road(). */
export function mixedDriftGeometry(track: Track, laps: number, seconds: number): Layout {
  if (track.start?.reversed || track.start?.ratio || track.splits?.length)
    throw new Error('Mixed Cups require a forward Drift course starting at the first gate.')
  return normalizeDriftGeometry({ routeKind: track.routeKind, laps, seconds, points: mixedDriftPoints(track) })
}

export function mixedDriftLayout(track: Track, laps: number, seconds: number): Layout {
  return { ...mixedDriftGeometry(track, laps, seconds), ...normalizeDriftAppearance(driftAppearance(track)) }
}
