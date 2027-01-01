export const DRIFT_HUNTER_TARGET = 5

/** Server-only evidence from a verified Drift replay, shared by Solo and Cup. */
export interface DriftQuestEvidence {
  readonly clean: boolean
  readonly skill: boolean
  readonly hunterPoints: number
}

export function validDriftQuestEvidence(raw: unknown): raw is DriftQuestEvidence {
  if (!raw || typeof raw !== 'object' || !('clean' in raw) || !('skill' in raw) || !('hunterPoints' in raw)) return false
  const { clean, skill, hunterPoints } = raw
  return typeof clean === 'boolean' && typeof hunterPoints === 'number' && Number.isSafeInteger(hunterPoints) &&
    hunterPoints >= 0 && hunterPoints <= DRIFT_HUNTER_TARGET && skill === (hunterPoints > 0)
}
