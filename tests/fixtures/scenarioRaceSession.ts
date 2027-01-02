import { raceFeedback } from './raceFeedback'
import type { ScoreStore } from '@/application/ports/storage'
import { RaceSession, type RaceSessionDependencies, type RaceSessionPort } from '@/application/race/raceSession'
import type { RaceStep } from '@/domain/race/raceEngine'
import type { DriverInput } from '@/domain/race/raceState'

type RaceScenarioOptions = Omit<RaceSessionDependencies, 'scoreStore' | 'feedback' | 'random'> &
  Partial<Pick<RaceSessionDependencies, 'feedback' | 'random'>>

export function createScenarioRace(scoreStore: ScoreStore, {
  feedback = raceFeedback(), random = { next: () => 0.5 }, ...options
}: RaceScenarioOptions = {}): RaceSession {
  return new RaceSession({ scoreStore, feedback, random, ...options })
}

export function advanceToFirstRaceTick(
  session: Pick<RaceSessionPort, 'advance'>, input: DriverInput = { steering: 0, throttle: 1, braking: false },
): void {
  session.advance(3.7, input)
  session.advance(0.02, input)
}

export function finishPlayerAt(time: number): RaceStep {
  return state => ({
    state: { ...state, phase: 'finished', vehicles: state.vehicles.map(vehicle =>
      vehicle.player ? { ...vehicle, finishedAt: time } : vehicle) },
    events: [{ type: 'race-finished', reason: 'finished' }],
  })
}
