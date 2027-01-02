import { RaceSession } from '@/application/race/raceSession'
import type { Track } from '@/domain/model'
import type { RaceStep } from '@/domain/race/raceEngine'
import type { RaceState } from '@/domain/race/raceState'

export function createVisualRaceSession(track: Track, step: RaceStep, laps = 3) {
  const session = new RaceSession({
    scoreStore: { forTrack: () => [], record: () => false, removeTrack: () => false },
    random: { next: () => 0.5 },
    feedback: { unlock() {}, setEnabled() {}, handle() {}, silenceContinuous() {}, destroy() {} },
    step,
  })
  session.start(track, { car: 'blue', difficulty: 'normal', laps })
  return session
}

export function createRaceRecoveryFixture(track: Track, advance: (state: RaceState) => RaceState) {
  let finishing = false
  const session = createVisualRaceSession(track, state => ({
    state: { ...advance(state), phase: finishing ? 'finished' : 'running' },
    events: finishing ? [{ type: 'race-finished', reason: 'water' }] : [],
  }))
  return { session, finish: () => { finishing = true } }
}
