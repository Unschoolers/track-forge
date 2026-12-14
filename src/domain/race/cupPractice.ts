import { cupCourseRaceRevision } from './remoteCupCourse.js'
import type { CupSnapshot } from './weeklyCupConfiguration.js'
import { decodeWeeklyGhostRounds, type WeeklyRoundGhost } from './weeklyCupGhost.js'

/** Validate the same ordered course, car and lap contract for private practice
 * and published remote Cups. Ghost data is client-reported, not a physics proof. */
export function matchesRemoteCupGhostRevisions(rounds: readonly WeeklyRoundGhost[]): boolean {
  return rounds.every(round => !round.trackId.startsWith('official-event-') ||
    (/^official-event-[a-f0-9]{64}$/.test(round.trackId) && round.revision === cupCourseRaceRevision(round.trackId)))
}

export function decodeCupPracticeRounds(value: unknown, snapshot: CupSnapshot): readonly WeeklyRoundGhost[] | undefined {
  const rounds = decodeWeeklyGhostRounds(value, snapshot.week, undefined, () => snapshot)
  if (!rounds || !matchesRemoteCupGhostRevisions(rounds) ||
      rounds.some(round => Math.round(round.replay.time * 1000) < 1 || round.replay.time > 3600)) return undefined
  return rounds
}
