import type { DriftCourse } from './driftCourse'
import { DRIFT_HUNTER_TARGET, type DriftQuestEvidence } from './driftQuestFacts'
import type { DriftScore } from './driftScoring'
import { bankedDriftSkill, DOUBLE_DRIFT_MULTIPLIER, driftSkillGoal } from './driftSkillGoal'

export { DRIFT_HUNTER_TARGET, validDriftQuestEvidence, type DriftQuestEvidence } from './driftQuestFacts'

const MULTIPLIER_STEP = 0.5

function bankedTier(before: DriftScore, after: DriftScore): number {
  // A new corner banks the previous slide. Only the finish also banks the new corner.
  const multiplier = after.finished ? Math.max(before.multiplier, after.multiplier) : before.multiplier
  return 1 + (multiplier - DOUBLE_DRIFT_MULTIPLIER) / MULTIPLIER_STEP
}

/** Observe the scorer's own bank and reset boundaries without changing the simulation. */
export function createDriftQuestTracker(course: Pick<DriftCourse, 'bendCount' | 'laps'>) {
  const goal = driftSkillGoal(course)
  let clean = true
  let hunterPoints = 0
  let creditedTier = 0

  function step(before: DriftScore, after: DriftScore, inBounds: boolean, recovered: boolean): void {
    if (recovered || !inBounds) clean = false
    if (bankedDriftSkill(goal, before, after)) {
      const tier = goal === 'finish' ? 1 : bankedTier(before, after)
      if (tier > creditedTier) {
        hunterPoints = Math.min(DRIFT_HUNTER_TARGET, hunterPoints + tier - creditedTier)
        creditedTier = tier
      }
    }
    if (after.linkedCorners.length === 0) creditedTier = 0
  }

  function result(): DriftQuestEvidence {
    return { clean, skill: hunterPoints > 0, hunterPoints }
  }

  return { step, result }
}
