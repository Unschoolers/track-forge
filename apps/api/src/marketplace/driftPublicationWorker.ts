import type { DriftPublicationLayout } from '../../../../src/domain/race/driftPublicationProof.js'
import { driftScore } from '../../../../src/domain/race/mixedCup.js'
import { validDriverCourse } from '../../../../src/domain/progression/driverXp.js'
import { validDriftQuestEvidence, type DriftQuestEvidence } from '../../../../src/domain/race/driftQuestFacts.js'
import { runBoundedVerificationWorker } from '../verification/boundedVerificationWorker.js'

export const DRIFT_PUBLICATION_WORKER = 'drift-publication-verifier'

export interface DriftPublicationJob {
  readonly layout: DriftPublicationLayout
  readonly proof: unknown
}

export type DriftVerificationJob =
  | { readonly kind: 'layout'; readonly layout: DriftPublicationLayout }
  | (DriftPublicationJob & { readonly kind: 'publication' | 'finish' })

export interface VerifiedDriftFinish {
  readonly course: string
  readonly score: number
  readonly elapsedMs: number
  readonly objectives: DriftQuestEvidence
}

function hasFinishFields(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && 'course' in value && 'score' in value &&
    'elapsedMs' in value && 'objectives' in value
}

function verify<Reply>(job: DriftVerificationJob, readReply: (reply: unknown) => Reply): Promise<Reply> {
  return runBoundedVerificationWorker({ url: new URL('../drift-publication-verifier.mjs', import.meta.url),
    workerData: DRIFT_PUBLICATION_WORKER, job, label: 'Drift', readReply })
}

export function verifyDriftPublication(job: DriftPublicationJob): Promise<boolean> {
  return verify({ ...job, kind: 'publication' }, reply => {
    if (typeof reply !== 'boolean') throw new Error('Unexpected Drift publication reply.')
    return reply
  })
}

export function verifyDriverDriftLayout(layout: DriftPublicationLayout): Promise<string | null> {
  return verify({ kind: 'layout', layout }, reply => {
    if (reply !== null && !validDriverCourse(reply)) throw new Error('Unexpected Drift layout reply.')
    return reply
  })
}

export function verifyDriverDriftFinish(job: DriftPublicationJob): Promise<VerifiedDriftFinish | null> {
  return verify({ ...job, kind: 'finish' }, reply => {
    if (reply === null) return null
    if (!hasFinishFields(reply))
      throw new Error('Missing Drift verification facts.')
    const { course, score, elapsedMs, objectives } = reply
    if (!validDriverCourse(course) || !driftScore(score) || typeof elapsedMs !== 'number' ||
      !Number.isSafeInteger(elapsedMs) || elapsedMs <= 0 || !validDriftQuestEvidence(objectives))
      throw new Error('Invalid Drift verification facts.')
    return { course, score, elapsedMs, objectives }
  })
}
