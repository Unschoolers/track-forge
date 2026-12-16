import type { ApiConfig } from '../infrastructure/config.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { describeVerifiedRace, MAX_GHOST_BYTES } from '../racing/raceRecords.js'
import { digest } from '../tracks/trackBackup.js'
import { decodeRaceProof, raceProofHash } from '../verification/replayVerification.js'
import type { VerifiedProof } from '../verification/replayWorker.js'
import type { CupProofAdmissionJob } from './cupProofAdmissionStore.js'
import { validCupRoundReceipt, type CupRoundReceipt } from './cupProofVerification.js'

const KIND = 'official-cup-round-ghost' as const
const MAX_GHOST_ITEM_BYTES = 1_800_000

interface GhostRow {
  readonly id: string
  readonly kind: typeof KIND
  readonly schemaVersion: 1
  readonly userId: string
  readonly jobId: string
  readonly ttl: -1
  readonly digest: string
  readonly content: string
}

function ghostId(job: CupProofAdmissionJob, contentDigest: string): string {
  return digest(JSON.stringify([KIND, job.id, contentDigest]))
}

function requireVerifiedIdentity(job: CupProofAdmissionJob, proof: VerifiedProof): void {
  const { session } = job
  const category = proof.category
  if (proof.userId !== job.userId || proof.sessionId !== session.sessionId ||
      proof.finishedAt !== job.receivedAt || category.trackId !== session.trackId ||
      category.revision !== session.revision || category.physicsVersion !== session.physicsVersion ||
      category.car !== session.setup.car || category.laps !== session.setup.laps ||
      category.mode !== 'time-trial' || category.difficulty !== 'normal' || category.build !== 'stock' ||
      proof.proofHash !== raceProofHash(session, decodeRaceProof(session.sessionId, job.raw).controls))
    throw new Error('Verified Cup result differs from the admitted proof.')
}

/** Called only with a result from the isolated verifier. A ghost is immutable
 * content, not a public best; the fenced receipt CAS publishes its pointer. */
export async function persistVerifiedCupRound(config: ApiConfig, job: CupProofAdmissionJob,
  proof: VerifiedProof, verificationMs: number): Promise<CupRoundReceipt> {
  requireVerifiedIdentity(job, proof)
  const described = describeVerifiedRace(proof, job.receivedAt)
  const ghostDigest = described.record.ghostDigest
  const id = ghostId(job, ghostDigest)
  const receipt = { timeMicros: proof.timeMicros, proofHash: proof.proofHash, ghostId: id, ghostDigest, verificationMs }
  if (!validCupRoundReceipt(receipt)) throw new Error('Invalid verified Cup round receipt.')
  const row: GhostRow = { id, kind: KIND, schemaVersion: 1, userId: job.userId, jobId: job.id,
    ttl: -1, digest: ghostDigest, content: described.content }
  if (Buffer.byteLength(JSON.stringify(row), 'utf8') > MAX_GHOST_ITEM_BYTES)
    throw new Error('Verified Cup ghost item exceeds storage budget.')
  try { await withCosmosRetry(() => cosmosContainer(config, 'players').items.create(row)) }
  catch (error) {
    // An ambiguous acknowledgement may have committed this exact immutable item.
    if (await readVerifiedCupRoundGhost(config, job, receipt) !== row.content) throw error
  }
  return receipt
}

export async function readVerifiedCupRoundGhost(config: ApiConfig, job: CupProofAdmissionJob,
  receipt: CupRoundReceipt): Promise<string> {
  if (!validCupRoundReceipt(receipt) || receipt.ghostId !== ghostId(job, receipt.ghostDigest))
    throw new Error('Invalid Cup round ghost reference.')
  const { resource } = await withCosmosRetry(() => cosmosContainer(config, 'players')
    .item(receipt.ghostId, job.userId).read<GhostRow>({ consistencyLevel: 'Strong' }))
  if (!resource || resource.id !== receipt.ghostId || resource.userId !== job.userId ||
      resource.jobId !== job.id || resource.kind !== KIND || resource.schemaVersion !== 1 || resource.ttl !== -1 ||
      resource.digest !== receipt.ghostDigest || typeof resource.content !== 'string' ||
      Buffer.byteLength(resource.content, 'utf8') > MAX_GHOST_BYTES || digest(resource.content) !== receipt.ghostDigest)
    throw new Error('Verified Cup round ghost is missing or changed.')
  return resource.content
}
