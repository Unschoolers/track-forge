import { driftSkillGoal } from '@/domain/race/driftSkillGoal'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import type { RaceSessionSnapshot } from './raceSession'

export function driftResult(snapshot: RaceSessionSnapshot) {
  const run = snapshot.setup?.driftTrial?.read()
  return run && run.status !== 'driving' && snapshot.state ? {
    skillGoal: driftSkillGoal(run.course),
    finished: run.status === 'finished', score: run.score.banked, bestSlide: run.score.bestSlide,
    elapsed: snapshot.state.elapsed, scoringSeconds: run.score.bankedTicks * RACE_TICK_SECONDS,
  } : undefined
}
