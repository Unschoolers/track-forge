import type { RaceSessionSnapshot } from '@/application/race/raceSessionTypes'
import { courseIdentity } from '@/application/race/raceRecords'
import type { DriverRaceFacts } from '@/domain/progression/driverXp'

/** Only authoritative local race-session results can become award facts.
 * This is not server replay verification or online eligibility by itself. */
export function driverRaceFacts(snapshot: RaceSessionSnapshot): (DriverRaceFacts & {
  readonly course: string
  readonly elapsedMs: number
}) | null {
  const { result, setup, track, playerRecovered } = snapshot
  if (!track || !setup || !result || result.trackId !== track.id || setup.previewSkin || result.featureLab ||
      result.outcome !== 'finished' || result.playerTime === null || !Number.isFinite(result.playerTime) ||
      result.playerTime <= 0 || typeof playerRecovered !== 'boolean') return null
  const mode = setup.mode ?? 'normal'
  if (mode === 'nearby' || mode === 'boost-practice' || (result.mode ?? 'normal') !== mode) return null
  const personalGhost = mode === 'ghost' && setup.weeklyGhost === undefined && !track.creatorChallenge
  const competitiveWin = mode === 'normal' && result.playerPlace === 1 && result.standings.some(driver => !driver.player)
  return { course: courseIdentity(track), car: setup.car, elapsedMs: Math.ceil(result.playerTime * 1000),
    competitiveWin, hardDifficulty: setup.difficulty === 'hard', recoveryFree: !playerRecovered,
    beatPersonalGhost: personalGhost && typeof result.ghostTime === 'number' &&
      Number.isFinite(result.ghostTime) && result.playerTime < result.ghostTime }
}
