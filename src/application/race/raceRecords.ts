import { OFFICIAL_CIRCUITS, OFFICIAL_TIME_TARGETS } from '@/domain/track/officialCircuits'
import { playerTuningLabel } from '@/domain/race/playerTuning'
import type { ScoreCategory, ScoreEntry } from '@/application/ports/storage'
import { normalizeRouteKind, type Track } from '@/domain/model'
import type { RaceSetup } from '@/application/race/raceSessionTypes'
import { normalizeTrackEnvironmentId, sceneryKindBelongsToEnvironment } from '@/domain/track/trackEnvironment'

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

export function raceCategory(track: Track, setup: RaceSetup): ScoreCategory {
  if (setup.mode === 'nearby' || setup.mode === 'boost-practice') {
    throw new Error(`${setup.mode} races do not have a ranked solo score category.`)
  }
  return { course: courseIdentity(track), laps: setup.laps, mode: setup.mode ?? 'normal', routeKind: normalizeRouteKind(track.routeKind) }
}

export function sameCategory(score: ScoreEntry, category: ScoreCategory, setup: Pick<RaceSetup, 'car' | 'difficulty'>): boolean {
  const other = score.category
  return !!other && other.course === category.course && other.laps === category.laps &&
    other.mode === category.mode &&
    normalizeRouteKind(other.routeKind) === normalizeRouteKind(category.routeKind) &&
    score.car === setup.car && score.difficulty === setup.difficulty
}

export function scoreCategoryLabel(score: ScoreEntry): string {
  const category = score.category
  if (!category) return 'Legacy · settings unknown'
  const build = score.playerTuning ? ` · ${playerTuningLabel(score.playerTuning)}` : ''
  if (category.routeKind === 'point-to-point') {
    const mode = category.mode === 'normal' ? 'Race AI' : category.mode === 'time-trial' ? 'Time Trial' : 'Ghost Race'
    return `${score.car} · ${score.difficulty} · ${mode}${build}`
  }
  return `${score.car} · ${score.difficulty} · ${category.laps} ${category.laps === 1 ? 'lap' : 'laps'} · ${category.mode}${build}`
}

export type TimeMedal = 'bronze' | 'silver' | 'gold'

/** Only promotions are awarded; finishing again at the same tier is not a new medal. */
export function promotedTimeMedal(previous: TimeMedal | null, current: TimeMedal | null): TimeMedal | null {
  const rank = (medal: TimeMedal | null): number =>
    medal === 'gold' ? 3 : medal === 'silver' ? 2 : medal === 'bronze' ? 1 : 0
  return rank(current) > rank(previous) ? current : null
}

export function medalTargets(track: Track): Readonly<Record<TimeMedal, number>> | null {
  const index = OFFICIAL_CIRCUITS.findIndex(({ track: official }) => official.id === track.id)
  const official = OFFICIAL_CIRCUITS[index]?.track
  return official && (official === track || courseIdentity(official) === courseIdentity(track))
    ? OFFICIAL_TIME_TARGETS[index] ?? null
    : null
}

export function timeMedal(track: Track, scores: readonly ScoreEntry[]): TimeMedal | null {
  const targets = medalTargets(track)
  if (!targets) return null
  const course = courseIdentity(track)
  let best = Infinity
  for (const { time, category } of scores) {
    if (Number.isFinite(time) && time > 0 && category?.course === course &&
      category.laps === 1) best = Math.min(best, time)
  }
  return best <= targets.gold ? 'gold' : best <= targets.silver ? 'silver' : best <= targets.bronze ? 'bronze' : null
}

export function nextMedalTarget(track: Track, medal: TimeMedal | null): { tier: TimeMedal; time: number } | null {
  const targets = medalTargets(track)
  if (!targets || medal === 'gold') return null
  const tier = medal === 'silver' ? 'gold' : medal === 'bronze' ? 'silver' : 'bronze'
  return { tier, time: targets[tier] }
}
