import { normalizeRouteKind, type Track } from '@/domain/model'
import { normalizeTrackEnvironmentId, sceneryKindBelongsToEnvironment } from './trackEnvironment'

/** Versioned, deterministic race-affecting content; metadata and authoring IDs are excluded. */
export function courseIdentity(track: Track): string {
  const environment = normalizeTrackEnvironmentId(track.environmentId)
  const canonical = JSON.stringify([2,
    track.points.map((p) => [p.x, p.y, p.surface, p.curve ?? 'smooth', p.tension ?? 0.5, p.structure ?? 'surface']),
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
  ])
  // Two independently seeded 32-bit FNV-1a streams yield a compact 64-bit digest.
  let first = 0x811c9dc5
  let second = 0x9e3779b9
  for (let i = 0; i < canonical.length; i++) {
    const code = canonical.charCodeAt(i)
    first = Math.imul(first ^ code, 0x01000193)
    second = Math.imul(second ^ code, 0x01000193)
  }
  return `${normalizeRouteKind(track.routeKind) === 'circuit' ? 'v3' : 'v3:point-to-point'}:${(first >>> 0).toString(16).padStart(8, '0')}${(second >>> 0).toString(16).padStart(8, '0')}`
}
