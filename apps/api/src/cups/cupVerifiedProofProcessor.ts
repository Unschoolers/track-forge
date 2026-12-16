import { randomUUID } from 'node:crypto'
import type { ApiConfig } from '../infrastructure/config.js'
import { ReplayProofRejected } from '../verification/replayErrors.js'
import type { ReplayWorkerRequest, VerifiedProof } from '../verification/replayWorker.js'
import { physicsVersion } from '../verification/replayVerification.js'
import { remoteVerifier } from '../verification/remoteVerifier.js'
import { digest } from '../tracks/trackBackup.js'
import { readRemoteCupCourse } from './weeklyCupCourseStore.js'
import { readCupManifest } from './weeklyCupManifestStore.js'
import { changeCupProofVerification, type CupProofAdmissionJob, type CupProofJobRef } from './cupProofAdmissionStore.js'
import { requireAdmittedCupProof, releaseResolvedCupProof } from './cupProofGate.js'
import { persistVerifiedCupRound } from './cupVerifiedRoundStore.js'
import { CUP_PROOF_LEASE_MS, CUP_PROOF_RETRY_MS, cupVerificationAvailable, ownsCupVerificationLease, type CupProofVerification } from './cupProofVerification.js'

interface Dependencies {
  readonly config: ApiConfig
  readonly course: (job: CupProofAdmissionJob) => Promise<string>
  readonly verify: (request: ReplayWorkerRequest) => Promise<VerifiedProof>
  readonly now?: () => number
}

type Outcome = { readonly verification: CupProofVerification } | { readonly resolution: { readonly kind: 'rejected' } }

/** The same processor is used for initial dispatch and recovery. The lifecycle
 * reservation survives verification and is released only after rejection or
 * the later durable score/receipt projection. */
export class CupVerifiedProofProcessor {
  constructor(private readonly dependencies: Dependencies) {}

  private now(): number { return (this.dependencies.now ?? Date.now)() }

  async process(ref: CupProofJobRef): Promise<CupProofAdmissionJob> {
    const config = this.dependencies.config
    const admitted = await requireAdmittedCupProof(config, ref)
    if (admitted.resolution) {
      await releaseResolvedCupProof(config, ref)
      return admitted
    }
    const leaseId = randomUUID()
    const job = await changeCupProofVerification(config, ref, current => {
      const now = this.now()
      if (!cupVerificationAvailable(current.verification, now)) return
      return { verification: { kind: 'leased', leaseId, until: now + CUP_PROOF_LEASE_MS } }
    })
    if (job.resolution) {
      await releaseResolvedCupProof(config, ref)
      return job
    }
    if (!ownsCupVerificationLease(job.verification, leaseId, this.now())) return job
    const outcome = await this.verify(job, ref, leaseId)
    const saved = await this.finish(ref, leaseId, outcome)
    if (saved.resolution) await releaseResolvedCupProof(config, ref)
    return saved
  }

  private async verify(job: CupProofAdmissionJob, ref: CupProofJobRef, leaseId: string): Promise<Outcome> {
    let proof: VerifiedProof
    const started = performance.now()
    try {
      const content = await this.dependencies.course(job)
      try {
        proof = await this.dependencies.verify({ session: job.session, userId: job.userId,
          content, raw: job.raw, receivedAt: job.receivedAt })
      } catch (error) {
        if (error instanceof ReplayProofRejected) return { resolution: { kind: 'rejected' } }
        throw error
      }
      const receipt = await persistVerifiedCupRound(this.dependencies.config, job, proof, Math.round(performance.now() - started))
      return { verification: { kind: 'verified', receipt } }
    } catch (error) {
      await this.finish(ref, leaseId, { verification: { kind: 'retry', retryAt: this.now() + CUP_PROOF_RETRY_MS } })
      throw error
    }
  }

  private finish(ref: CupProofJobRef, leaseId: string, outcome: Outcome): Promise<CupProofAdmissionJob> {
    return changeCupProofVerification(this.dependencies.config, ref, job =>
      ownsCupVerificationLease(job.verification, leaseId, this.now()) ? outcome : undefined)
  }
}

async function frozenCourse(config: ApiConfig, job: CupProofAdmissionJob): Promise<string> {
  const context = job.session.setup.cup
  if (!context || job.session.physicsVersion !== await physicsVersion())
    throw new Error('Pending Cup proof requires its original verifier build.')
  const manifest = await readCupManifest(config, job.week, 'Strong')
  if (!manifest || manifest.revision !== context.revision) throw new Error('Admitted Cup manifest unavailable.')
  const courseId = manifest.snapshot.trackIds[context.roundIndex]
  if (!courseId || digest(JSON.stringify(['weekly-cup-course', courseId])) !== job.session.trackId)
    throw new Error('Admitted Cup round identity changed.')
  const course = await readRemoteCupCourse(config, courseId)
  if (!course || course.contentDigest !== job.session.revision) throw new Error('Admitted Cup course unavailable or changed.')
  return course.content
}

export function createCupVerifiedProofProcessor(config: ApiConfig): CupVerifiedProofProcessor {
  return new CupVerifiedProofProcessor({ config, course: job => frozenCourse(config, job),
    verify: request => remoteVerifier.verify(request) })
}
