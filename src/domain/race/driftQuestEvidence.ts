import type { DriftCourse } from './driftCourse'
import { DRIFT_HUNTER_TARGET, type DriftQuestEvidence } from './driftQuestFacts'
import type { DriftScore } from './driftScoring'
import { bankedDriftSkill, DOUBLE_DRIFT_MULTIPLIER, driftSkillGoal } from './driftSkillGoal'

export { DRIFT_HUNTER_TARGET, validDriftQuestEvidence, type DriftQuestEvidence } from './driftQuestFacts'

const MULTIPLIER_STEP = 0.5

function bankedTier(before: DriftScore, after: DriftScore): number {
  // A new corner banks the previous slide. Only the finish also banks the new corner.
  const multiplier = after.finished ? Math.max(before.pendingMultiplier, after.multiplier) : before.pendingMultiplier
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
    // Keep the prior credit until a delayed slide banks or is lost. A new bend
    // can settle it on the same tick that the next chain begins.
    const settledExpired = before.pendingMultiplier > before.multiplier && after.bankedTicks > before.bankedTicks
    if (settledExpired || (after.linkedCorners.length === 0 && !after.pendingTicks)) creditedTier = 0
  }

  function result(): DriftQuestEvidence {
    return { clean, skill: hunterPoints > 0, hunterPoints }
  }

  return { step, result }
}
