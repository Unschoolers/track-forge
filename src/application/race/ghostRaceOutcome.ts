import { beatsGhost } from '@/domain/track/creatorGhostChallenge'
import type { RaceResult } from './raceSessionTypes'

/** Use the existing results/challenge tie tolerance for every ghost victory. */
export function ghostRaceOutcome(result: RaceResult): 'won' | 'tied' | 'lost' | undefined {
  const { playerTime, ghostTime } = result
  if (result.outcome !== 'finished' || playerTime === null || ghostTime === undefined ||
      !Number.isFinite(playerTime) || !Number.isFinite(ghostTime) || playerTime <= 0 || ghostTime <= 0) return undefined
  if (beatsGhost(playerTime, ghostTime)) return 'won'
  return beatsGhost(ghostTime, playerTime) ? 'lost' : 'tied'
}
