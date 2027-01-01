import type { ArcadeKind, ArcadeScore } from '../../../../src/domain/playground/arcade.js'
import type { ArcadeQuestEvidence } from '../../../../src/domain/progression/featuredQuests.js'
import { runBoundedVerificationWorker } from '../verification/boundedVerificationWorker.js'

export const ARCADE_WORKER = 'arcade-verifier'

export interface ValidatedArcadeLevel {
  readonly kind: ArcadeKind
  readonly level: unknown
}

export interface VerifiedArcadeRun {
  readonly score: ArcadeScore
  readonly evidence: ArcadeQuestEvidence
}

export type ArcadeWorkerJob =
  | { readonly kind: 'validate'; readonly level: unknown }
  | { readonly kind: 'verify'; readonly level: unknown; readonly proof: unknown }

export type ArcadeWorkerReply =
  | { readonly kind: 'validate'; readonly result: ValidatedArcadeLevel | null }
  | { readonly kind: 'verify'; readonly result: VerifiedArcadeRun | null }

export function runArcadeJob(job: ArcadeWorkerJob): Promise<ArcadeWorkerReply> {
  return runBoundedVerificationWorker({ url: new URL('../arcade-verifier.mjs', import.meta.url), workerData: ARCADE_WORKER,
    job, label: 'Arcade', readReply: value => {
      const reply = value as ArcadeWorkerReply | undefined
      if (reply?.kind !== job.kind) throw new Error('Unexpected Arcade verifier reply.')
      return reply
    } })
}
