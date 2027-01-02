import type { DriftScore } from './driftScoring'
import type { DriftCourse } from './driftCourse'

export const DOUBLE_DRIFT_MULTIPLIER = 2
const BENDS_FOR_DOUBLE = 3
export type DriftSkillGoal = 'combo' | 'finish'

/** The scoring engine gives each lap its own bend IDs. A straight never adds a link. */
export function driftSkillGoal(course: Pick<DriftCourse, 'bendCount' | 'laps'>): DriftSkillGoal {
  return course.bendCount * course.laps >= BENDS_FOR_DOUBLE ? 'combo' : 'finish'
}

/** Settling on the line banks the previous slide too. Require a new scoring tick for a drifting finish. */
export function bankedDriftSkill(goal: DriftSkillGoal, before: DriftScore, after: DriftScore): boolean {
  if (after.bankedTicks <= before.bankedTicks) return false
  const scoredOnLine = after.finished && after.bankedTicks > before.bankedTicks + before.pendingTicks
  if (goal === 'finish') return scoredOnLine
  const bankedCombo = before.pendingTicks > 0 && before.pendingMultiplier >= DOUBLE_DRIFT_MULTIPLIER
  return bankedCombo || (scoredOnLine && after.multiplier >= DOUBLE_DRIFT_MULTIPLIER)
}
