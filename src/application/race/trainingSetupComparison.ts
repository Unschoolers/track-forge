import type { RaceSessionSnapshot } from './raceSessionTypes'
import { PLAYER_ATTRIBUTES, type PlayerStatAllocation } from '@/domain/race/playerStatAllocation'

export interface TrainingSetupComparison {
  readonly previousTime: number
  /** Current finish minus previous finish, in seconds. */
  readonly timeDelta: number
  readonly previous: PlayerStatAllocation
  readonly current: PlayerStatAllocation
}

interface TrainingFinish {
  readonly time: number
  readonly allocation: PlayerStatAllocation
}

function completedTime(result: RaceSessionSnapshot['result']): number | undefined {
  if (result?.outcome !== 'finished') return undefined
  const time = result.playerTime
  return time !== null && Number.isFinite(time) && time > 0 ? time : undefined
}

/** Keep the two most recent distinct builds per round so same-build retries retain their reference. */
export class TrainingSetupHistory {
  private scope: string | undefined
  private readonly rounds = new Map<string, readonly TrainingFinish[]>()

  setScope(scope: string | undefined): void {
    if (this.scope === scope) return
    this.rounds.clear()
    this.scope = scope
  }

  finish({ track, setup, result }: Pick<RaceSessionSnapshot, 'track' | 'setup' | 'result'>): TrainingSetupComparison | undefined {
    const tuning = setup?.playerTuning
    const time = completedTime(result)
    if (!this.scope || !track || !setup?.cupTraining || !tuning || time === undefined) return undefined

    const key = JSON.stringify([track.id, track.raceRevision, setup.car, setup.laps, setup.lighting,
      setup.weather, setup.difficulty, tuning.revision])
    const current = tuning.allocation
    const previous = this.rounds.get(key)?.find(({ allocation }) =>
      PLAYER_ATTRIBUTES.some(attribute => allocation[attribute] !== current[attribute]))
    const latest = { time, allocation: current }
    this.rounds.set(key, previous ? [latest, previous] : [latest])
    return previous && { previousTime: previous.time, timeDelta: time - previous.time, previous: previous.allocation, current }
  }
}
