import type { DriftPublicationLayout } from '../../../../src/domain/race/driftPublicationProof.js'
import { runBoundedVerificationWorker } from '../verification/boundedVerificationWorker.js'

export const DRIFT_PUBLICATION_WORKER = 'drift-publication-verifier'

export interface DriftPublicationJob {
  readonly layout: DriftPublicationLayout
  readonly proof: unknown
}

export function verifyDriftPublication(job: DriftPublicationJob): Promise<boolean> {
  return runBoundedVerificationWorker({ url: new URL('../drift-publication-verifier.mjs', import.meta.url),
    workerData: DRIFT_PUBLICATION_WORKER, job, label: 'Drift', readReply: reply => {
      if (typeof reply !== 'boolean') throw new Error('Unexpected Drift verifier reply.')
      return reply
    } })
}
