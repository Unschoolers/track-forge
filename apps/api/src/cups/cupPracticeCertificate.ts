import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { digest, isDigest } from '../tracks/trackBackup.js'
import { decodeRaceProof } from '../verification/replayVerification.js'
import { MAX_REPLAY_BYTES, MAX_REPLAY_TICKS } from '../verification/replayContract.js'
import { matchesPracticeCalibration, type PracticeProofJob } from './cupPracticeProofTypes.js'

export interface PracticeCertificateIdentity {
  readonly userId: string
  readonly draftId: string
  readonly revision: string
  readonly physicsVersion: string
  readonly roundIndex: number
  readonly courseDigest: string
}
export interface PracticeCertificate extends PracticeCertificateIdentity {
  readonly timeMicros: number
  readonly driftPoints?: number
  readonly proofHash: string
  readonly verificationMs: number
  readonly ticks: number
  readonly proofBytes: number
}
export interface PracticeCertificateDocument extends PracticeCertificate {
  readonly id: string
  readonly kind: 'cup-practice-certificate'
  readonly schemaVersion: 1
  readonly ttl: -1
}
// Draft IDs already bind the definition and ordered signed exports. Keep one current
// certificate per immutable draft/round: verifier or frozen-format upgrades supersede
// stale evidence rather than accumulating historical certificates on every deployment.
function certificateId(identity: PracticeCertificateIdentity): string {
  return digest(JSON.stringify(['cup-practice-certificate-v1', identity.draftId, identity.roundIndex]))
}
export function certificateIdentity(draftId: string, session: PracticeProofJob['session']): PracticeCertificateIdentity {
  const cup = session.setup.cup
  if (!cup) throw new Error('Missing practice round identity.')
  return { userId: session.userId, draftId, revision: cup.revision, physicsVersion: session.physicsVersion,
    roundIndex: cup.roundIndex, courseDigest: session.revision }
}
export function certificateDocument(job: PracticeProofJob): PracticeCertificateDocument {
  const submission = job.submission
  const receipt = submission?.receipt
  if (!submission || !receipt || receipt.verificationMs === undefined) throw new Error('Missing complete practice receipt.')
  const identity = certificateIdentity(job.draftId, job.session)
  const certificate: PracticeCertificateDocument = { ...identity, id: certificateId(identity), kind: 'cup-practice-certificate', schemaVersion: 1, ttl: -1,
    timeMicros: receipt.timeMicros, proofHash: receipt.proofHash, verificationMs: receipt.verificationMs,
    ...(receipt.driftPoints === undefined ? {} : { driftPoints: receipt.driftPoints }),
    ticks: decodeRaceProof(job.session.sessionId, submission.raw).ticks, proofBytes: Buffer.byteLength(submission.raw, 'utf8') }
  if (!validMetrics(certificate) || !matchesPracticeCalibration(job.calibration, identity.roundIndex, certificate))
    throw new Error('Invalid practice certificate metrics.')
  return certificate
}
function validMetrics(row: PracticeCertificate): boolean {
  return isDigest(row.proofHash) && Number.isSafeInteger(row.timeMicros) && row.timeMicros > 0 && row.timeMicros <= 300_000_000 &&
    Number.isSafeInteger(row.verificationMs) && row.verificationMs >= 0 &&
    validProofSize(row) && validDriftPoints(row.driftPoints)
}
function validProofSize({ ticks, proofBytes }: PracticeCertificate): boolean {
  return Number.isSafeInteger(ticks) && ticks > 0 && ticks <= MAX_REPLAY_TICKS &&
    Number.isSafeInteger(proofBytes) && proofBytes > 0 && proofBytes <= MAX_REPLAY_BYTES
}
function validDriftPoints(points: number | undefined) {
  return points === undefined || (Number.isSafeInteger(points) && points > 0)
}
/** Reviewed forward compatibility for completed practice certificates only.
 * The archived production verifier bundles differ solely in the Monster Truck
 * cosmetic registry/description. Existing accepted courses and replay behavior
 * are unchanged. Any other verifier digest still requires fresh certification.
 * Never use this exception for issued sessions, pending proofs or race scoring.
 */
function compatiblePracticeVerifier(certified: string, current: string): boolean {
  return certified === current ||
    (certified === 'b5696474481cfa7cd356f90c30a9a2287c70eb1d4f60ba786b380655ebd82de5' &&
      current === '5fd028fe82d72e494540debe340d4a41b4ec20b25be8ef3027b9284781265d94')
}

export function matchPracticeCertificate(row: PracticeCertificateDocument, identity: PracticeCertificateIdentity): PracticeCertificate | null {
  if (row.id !== certificateId(identity) || row.kind !== 'cup-practice-certificate' || row.schemaVersion !== 1 ||
      row.userId !== identity.userId || row.draftId !== identity.draftId || row.roundIndex !== identity.roundIndex ||
      !validMetrics(row)) throw new Error('Invalid stored practice certificate.')
  if (row.revision !== identity.revision || !compatiblePracticeVerifier(row.physicsVersion, identity.physicsVersion) || row.courseDigest !== identity.courseDigest)
    return null
  const { timeMicros, driftPoints, proofHash, verificationMs, ticks, proofBytes } = row
  return { ...identity, physicsVersion: row.physicsVersion, timeMicros, proofHash, verificationMs, ticks, proofBytes,
    ...(driftPoints === undefined ? {} : { driftPoints }) }
}
export async function readPracticeCertificate(config: ApiConfig, identity: PracticeCertificateIdentity): Promise<PracticeCertificate | null> {
  await requireAccountNotDeleting(config, identity.userId)
  try {
    const { resource } = await withCosmosRetry(() => cosmosContainer(config, 'players')
      .item(certificateId(identity), identity.userId).read<PracticeCertificateDocument>())
    return resource ? matchPracticeCertificate(resource, identity) : null
  } catch (error) {
    if (isNotFoundError(error)) return null
    throw error
  }
}
