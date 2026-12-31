import type { Track } from '@/domain/model'
import { CAR_IDS } from '@/domain/model'
import { DRIVER_XP, driverRaceAward, emptyTrackMastery, isDriverXpCourseLengthEligible, masteryStars, type DriverProgressSnapshot, type TrackMastery } from '@/domain/progression/driverXp'
import type { Preferences } from '@/application/ports/storage'
import { courseIdentity } from '@/application/race/raceRecords'
import type { GhostSetup } from '@/application/race/ghostReplay'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { validateTrack } from '@/domain/track/trackValidation'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { isRaceLapCount } from '@/domain/race/raceLaps'

type RaceSelection = Pick<Preferences, 'car' | 'difficulty' | 'raceMode' | 'raceLaps'>

export interface MasteryChallenge {
  readonly track: Track
  readonly stars: number
  readonly winningCars: TrackMastery['winningCars']
  readonly goal: string
  readonly action: string
  readonly bonus: number
  readonly setup: RaceSelection
}

export interface MasteryOverview {
  readonly mastered: number
  readonly total: number
  readonly recommendations: readonly MasteryChallenge[]
}

function nextChallenge(track: Track, mastery: TrackMastery, preferences: Preferences,
  ghosts: (track: Track) => readonly GhostSetup[]): MasteryChallenge {
  const stars = masteryStars(mastery)
  const missingCar = CAR_IDS.find(car => !mastery.winningCars.includes(car))
  const setup: RaceSelection = { car: missingCar ?? preferences.car, difficulty: preferences.difficulty,
    raceMode: 'normal', raceLaps: track.routeKind === 'point-to-point' ? 1 : preferences.raceLaps ?? 2 }
  const base = { track, stars, winningCars: mastery.winningCars, bonus: DRIVER_XP.masteryStar + (stars === 4 ? DRIVER_XP.fullMastery : 0) }
  if (!mastery.hardWin) return { ...base, goal: 'Win on Hard', action: 'Race Hard', bonus: driverRaceAward(mastery, { car: setup.car, competitiveWin: true, hardDifficulty: true, recoveryFree: false, beatPersonalGhost: false }).masteryBonus, setup: { ...setup, difficulty: 'hard' } }
  if (missingCar) {
    const name = missingCar.charAt(0).toUpperCase() + missingCar.slice(1)
    return { ...base, goal: `Win with ${name}`, action: `Race ${name}`, bonus: driverRaceAward(mastery, { car: missingCar, competitiveWin: true, hardDifficulty: setup.difficulty === 'hard', recoveryFree: false, beatPersonalGhost: false }).masteryBonus, setup }
  }
  if (!mastery.cleanFinish) return { ...base, goal: 'Finish without recovery', action: 'Race clean', setup }
  const ghost = ghosts(track).find(candidate => isRaceLapCount(candidate.laps))
  if (ghost && isRaceLapCount(ghost.laps)) return { ...base, goal: 'Beat your personal ghost', action: 'Race ghost',
    setup: { ...setup, car: ghost.car, raceLaps: ghost.laps, raceMode: 'ghost' } }
  return { ...base, goal: 'Set a personal best to unlock a ghost race', action: 'Set ghost', bonus: 0, setup }
}

/** Cache eligibility by immutable track object, not by display name or library ID.
 * Do not build track previews or scan ghost storage for the entire library. */
export class MasteryRecommendations {
  private readonly eligible = new WeakMap<Track, boolean>()

  constructor(private readonly geometry: Pick<TrackGeometryService, 'get'>,
    private readonly ghosts: (track: Track) => readonly GhostSetup[]) {}

  private isEligible(track: Track): boolean {
    if (track.drift) return false
    const cached = this.eligible.get(track)
    if (cached !== undefined) return cached
    const path = this.geometry.get(track).path
    const eligible = isDriverXpCourseLengthEligible(path.totalLength) && validateTrack(track, path.totalLength, path).ready
    this.eligible.set(track, eligible)
    return eligible
  }

  project(progress: DriverProgressSnapshot, tracks: readonly Track[], preferences: Preferences): MasteryOverview {
    const courses = new Map<string, Track>()
    for (const track of [...OFFICIAL_COURSES.map(course => course.track), ...tracks]) {
      // Inbox challenges are locked to another player's ghost. Use the original
      // ordinary course when available, never mutate a received challenge.
      if (track.inboxChallengeOrigin || !this.isEligible(track)) continue
      courses.set(courseIdentity(track), track)
    }
    const entries = [...courses].map(([identity, track]) => ({
      track, mastery: progress.mastery[identity] ?? emptyTrackMastery(),
    }))
    const unfinished = entries.filter(entry => masteryStars(entry.mastery) < 5)
      .sort((a, b) => masteryStars(b.mastery) - masteryStars(a.mastery) || b.track.updatedAt - a.track.updatedAt ||
        a.track.name.localeCompare(b.track.name))
    const recommendations = unfinished.slice(0, 10).map(({ track, mastery }) => {
      // Ordinary Career racing uses the player's own ghost, not a published
      // creator's replay. Keep the stored track and external challenge intact.
      const { creatorChallenge: _creatorChallenge, ...solo } = track
      return nextChallenge(solo, mastery, preferences, this.ghosts)
    })
    return { mastered: entries.length - unfinished.length, total: entries.length, recommendations }
  }
}
