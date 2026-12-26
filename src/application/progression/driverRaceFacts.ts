import { beatsGhost } from '@/domain/track/creatorGhostChallenge'
import { ghostRaceOutcome } from '@/application/race/ghostRaceOutcome'
import { isVehicleTestDrive, type RaceResult, type RaceSessionSnapshot, type RaceSetup } from '@/application/race/raceSessionTypes'
import { courseIdentity } from '@/application/race/raceRecords'
import type { DriverRaceFacts } from '@/domain/progression/driverXp'

function eligibleRaceMode(setup: RaceSetup, result: RaceResult): boolean {
  const mode = setup.mode ?? 'normal'
  return !setup.cupTraining && !isVehicleTestDrive(setup) && mode !== 'nearby' && mode !== 'boost-practice' && (result.mode ?? 'normal') === mode
}

function beatsPersonalTarget(snapshot: RaceSessionSnapshot, result: RaceResult): boolean {
  if (result.mode !== 'ghost' || ghostRaceOutcome(result) !== 'won') return false
  if (snapshot.ghostOrigin === 'personal') return true
  return snapshot.ghostOrigin === 'creator' && snapshot.personalGhostTime !== undefined &&
    result.playerTime !== null && beatsGhost(result.playerTime, snapshot.personalGhostTime)
}

/** Only authoritative local race-session results can become award facts.
 * This is not server replay verification or online eligibility by itself. */
export function driverRaceFacts(snapshot: RaceSessionSnapshot): (DriverRaceFacts & {
  readonly course: string
  readonly elapsedMs: number
}) | null {
  const { result, setup, track, playerRecovered } = snapshot
  if (!track || !setup || !result || result.trackId !== track.id || result.practiceOnly ||
      result.outcome !== 'finished' || result.playerTime === null || !Number.isFinite(result.playerTime) ||
      result.playerTime <= 0 || typeof playerRecovered !== 'boolean') return null
  const mode = setup.mode ?? 'normal'
  if (!eligibleRaceMode(setup, result)) return null
  const competitiveWin = mode === 'normal' && result.playerPlace === 1 && result.standings.some(driver => !driver.player)
  return { course: courseIdentity(track), car: setup.car, elapsedMs: Math.ceil(result.playerTime * 1000),
    competitiveWin, hardDifficulty: setup.difficulty === 'hard', recoveryFree: !playerRecovered,
    beatPersonalGhost: beatsPersonalTarget(snapshot, result) }
}
