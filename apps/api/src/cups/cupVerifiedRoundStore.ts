import type { ApiConfig } from '../infrastructure/config.js'
import { readCurrentPartitionItem } from '../infrastructure/partitionSessionFence.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { describeVerifiedRace, MAX_GHOST_BYTES } from '../racing/raceRecords.js'
import { digest } from '../tracks/trackBackup.js'
import { decodeRaceProof, raceProofHash, replayBuildIdentity, validReplayDriftPoints } from '../verification/replayVerification.js'
import type { VerifiedProof } from '../verification/replayWorker.js'
import { readStoredProof, type CupProofAdmissionJob } from './cupProofAdmissionStore.js'
import { writePlayerOwnerBatch } from '../infrastructure/playerOwnerBatch.js'
import { ownsCupVerificationLease, validCupRoundReceipt, type CupRoundReceipt } from './cupProofVerification.js'

const KIND = 'official-cup-round-ghost' as const
const MAX_GHOST_ITEM_BYTES = 1_800_000

export interface GhostRow {
  readonly id: string
  readonly kind: typeof KIND
  readonly schemaVersion: 1
  readonly userId: string
  readonly jobId: string
  readonly week: number
  readonly ttl: -1
  readonly digest: string
  readonly content: string
}

export function ghostId(job: CupProofAdmissionJob, contentDigest: string): string {
  return digest(JSON.stringify([KIND, job.id, contentDigest]))
}

function requireVerifiedIdentity(job: CupProofAdmissionJob, proof: VerifiedProof): void {
  const { session } = job
  if (!validReplayDriftPoints(proof.driftPoints, session.setup.cup?.driftSeconds))
    throw new Error('Verified Cup result has the wrong discipline.')
  if (proof.userId !== job.userId || proof.sessionId !== session.sessionId ||
      proof.finishedAt !== job.receivedAt || !sameReplayCategory(proof.category, session) ||
      proof.proofHash !== raceProofHash(session, decodeRaceProof(session.sessionId, job.raw).controls))
    throw new Error('Verified Cup result differs from the admitted proof.')
}

function sameReplayCategory(category: VerifiedProof['category'], session: CupProofAdmissionJob['session']): boolean {
  return category.trackId === session.trackId && category.revision === session.revision &&
    category.physicsVersion === session.physicsVersion && category.car === session.setup.car &&
    category.laps === session.setup.laps && category.mode === 'time-trial' && category.difficulty === 'normal' &&
    category.build === replayBuildIdentity(session.setup)
}

export function verifiedRound(job: CupProofAdmissionJob, proof: VerifiedProof, verificationMs: number) {
  requireVerifiedIdentity(job, proof)
  const described = describeVerifiedRace(proof, job.receivedAt)
  const ghostDigest = described.record.ghostDigest
  const id = ghostId(job, ghostDigest)
  const receipt: CupRoundReceipt = { timeMicros: proof.timeMicros, proofHash: proof.proofHash, ghostId: id, ghostDigest, verificationMs,
    ...(proof.driftPoints === undefined ? {} : { driftPoints: proof.driftPoints }),
    ...(proof.driftQuest === undefined ? {} : { driftQuest: proof.driftQuest }) }
  if (!validCupRoundReceipt(receipt)) throw new Error('Invalid verified Cup round receipt.')
  const row: GhostRow = { id, kind: KIND, schemaVersion: 1, userId: job.userId, jobId: job.id, week: job.week,
    ttl: -1, digest: ghostDigest, content: described.content }
  if (Buffer.byteLength(JSON.stringify(row), 'utf8') > MAX_GHOST_ITEM_BYTES)
    throw new Error('Verified Cup ghost item exceeds storage budget.')
  return { row, receipt }
}

/** Ghost and verified receipt commit in one owner transaction. A stale worker
 * cannot create a ghost after cancellation or proof deletion. Patch avoids
 * resending the potentially large canonical tape in the batch. */
export async function persistVerifiedCupRound(config: ApiConfig, job: CupProofAdmissionJob,
  proof: VerifiedProof, verificationMs: number, clock = Date.now): Promise<CupProofAdmissionJob> {
  if (job.verification?.kind !== 'leased') throw new Error('Missing verification lease.')
  const leaseId = job.verification.leaseId
  const { row, receipt } = verifiedRound(job, proof, verificationMs)
  const ref = { userId: job.userId, jobId: job.id }
  const verification = { kind: 'verified', receipt } as const
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = await readStoredProof(config, ref)
    if (!current) throw new Error('Durable Cup proof job is missing.')
    const now = clock()
    if (!ownsCupVerificationLease(current.job.verification, leaseId, now)) return current.job
    const committed = await writePlayerOwnerBatch(config, ref.userId, [
      { operationType: 'Patch', id: ref.jobId, ifMatch: current.etag, resourceBody: {
        condition: `FROM c WHERE NOT IS_DEFINED(c.resolution) AND c.verification.kind = "leased" AND c.verification.leaseId = ${JSON.stringify(leaseId)} AND c.verification.until > ${now}`,
        operations: [{ op: 'set', path: '/verification', value: verification }],
      } },
      { operationType: 'Create', resourceBody: JSON.parse(JSON.stringify(row)) },
    ])
    if (committed) return { ...current.job, verification }
  }
  throw new Error('Cup round receipt changed repeatedly during persistence.')
}

export async function readVerifiedCupRoundGhost(config: ApiConfig, job: CupProofAdmissionJob,
  receipt: CupRoundReceipt): Promise<string> {
  if (!validCupRoundReceipt(receipt) || receipt.ghostId !== ghostId(job, receipt.ghostDigest))
    throw new Error('Invalid Cup round ghost reference.')
  const { resource } = await readCurrentPartitionItem<GhostRow>(cosmosContainer(config, 'players'), 'userId', job.userId, receipt.ghostId)
  return validatedCupRoundGhost(resource, job, receipt)
}

export function validatedCupRoundGhost(resource: GhostRow | undefined, job: CupProofAdmissionJob, receipt: CupRoundReceipt): string {
  if (!validCupRoundReceipt(receipt) || receipt.ghostId !== ghostId(job, receipt.ghostDigest) ||
      !resource || resource.id !== receipt.ghostId || resource.userId !== job.userId ||
      resource.jobId !== job.id || resource.kind !== KIND || resource.schemaVersion !== 1 || resource.ttl !== -1 ||
      resource.digest !== receipt.ghostDigest || typeof resource.content !== 'string' ||
      Buffer.byteLength(resource.content, 'utf8') > MAX_GHOST_BYTES || digest(resource.content) !== receipt.ghostDigest)
    throw new Error('Verified Cup round ghost is missing or changed.')
  return resource.content
}
