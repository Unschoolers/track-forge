import { normalizeRouteKind, type Track, type TrackPoint } from '@/domain/model'
import { normalizeTrackEnvironmentId, sceneryKindBelongsToEnvironment } from './trackEnvironment'

function physicalControl(point: TrackPoint): readonly (number | string)[] {
  return [point.x, point.y, point.surface, point.curve ?? 'smooth', point.tension ?? 0.5, point.structure ?? 'surface']
}

function canonicalSplits(track: Track) {
  const sectionIndexes = new Map(track.points.map((point, index) => [point.id, index]))
  return track.splits?.map(split => JSON.stringify([
    [sectionIndexes.get(split.entry.sectionId), split.entry.fraction],
    [sectionIndexes.get(split.exit.sectionId), split.exit.fraction],
    split.interior.map(physicalControl),
  ])).sort()
}

function standardCourse(track: Track) {
  const splitCourse = Boolean(track.splits?.length)
  const environment = normalizeTrackEnvironmentId(track.environmentId)
  return JSON.stringify([2,
    track.points.map(physicalControl),
    track.trees.map((tree) => [tree.x, tree.y]),
    [track.terrain.cellSize, [...track.terrain.cells].sort((a, b) => a.column - b.column || a.row - b.row || a.kind.localeCompare(b.kind)).map((cell) =>
      'level' in cell && cell.level === 2
        ? [cell.column, cell.row, cell.kind, 2]
        : [cell.column, cell.row, cell.kind])],
    [track.start?.ratio ?? 0, track.start?.reversed ?? false],
    ...(track.recoveryCheckpoints?.length ? [
      track.recoveryCheckpoints,
      (track.scenery ?? []).filter(prop => sceneryKindBelongsToEnvironment(prop.kind, environment))
        .map(prop => [prop.kind, prop.x, prop.y]),
    ] : []),
    ...(splitCourse ? [canonicalSplits(track)] : []),
  ])
}

/** Versioned, deterministic race-affecting content; metadata and authoring IDs are excluded. */
export function courseIdentity(track: Track): string {
  const canonical = track.drift
    ? JSON.stringify(['drift', track.drift.seconds, track.drift.laps, track.points.map(physicalControl)])
    : standardCourse(track)
  // Two independently seeded 32-bit FNV-1a streams yield a compact 64-bit digest.
  let first = 0x811c9dc5
  let second = 0x9e3779b9
  for (let i = 0; i < canonical.length; i++) {
    const code = canonical.charCodeAt(i)
    first = Math.imul(first ^ code, 0x01000193)
    second = Math.imul(second ^ code, 0x01000193)
  }
  const route = normalizeRouteKind(track.routeKind) === 'circuit' ? '' : ':point-to-point'
  return `v3${route}:${(first >>> 0).toString(16).padStart(8, '0')}${(second >>> 0).toString(16).padStart(8, '0')}`
}
