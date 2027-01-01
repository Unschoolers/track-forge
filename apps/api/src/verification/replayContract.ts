import { validDriftQuestEvidence, type DriftQuestEvidence } from '../../../../src/domain/race/driftQuestFacts.js'
import { driftScore } from '../../../../src/domain/race/mixedCup.js'
import type { ReplayOutcome } from '../../../../src/domain/race/replayContract.js'

// Preserve the API's existing import boundary while sharing one portable protocol.
export * from '../../../../src/domain/race/replayContract.js'

/** Only the verifier produces these facts. Retained Cup bundles predate them. */
export type ServerReplayOutcome = ReplayOutcome & { readonly driftQuest?: DriftQuestEvidence }

export function validDriftReplayFields(points: unknown, evidence: unknown): boolean {
  if (points === undefined) return evidence === undefined
  return driftScore(points) && (evidence === undefined || validDriftQuestEvidence(evidence))
}
