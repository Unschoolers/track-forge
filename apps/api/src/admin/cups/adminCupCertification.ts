import type { ApiConfig } from '../../infrastructure/config.js'
import type { CupDraft } from './adminCupDrafts.js'
import { draftCertificationSources, snapshotFromDraft } from './adminCupPublicationPreview.js'
import { configuredAdminOwner } from '../adminIdentity.js'
import { cupSnapshotRevision } from '../../cups/historicalCupManifest.js'
import { prepareDraftCupCourses } from '../../cups/weeklyCupCourseStore.js'
import { readPracticeCertificate, type PracticeCertificateIdentity } from '../../cups/cupPracticeCertificate.js'
import { matchesPracticeCalibration } from '../../cups/cupPracticeProofTypes.js'
import { physicsVersion } from '../../verification/replayVerification.js'

export interface CertificationTarget {
  readonly revision: string
  readonly rounds: readonly { readonly contentDigest: string }[]
}
async function targetFromDraft(draft: CupDraft): Promise<CertificationTarget> {
  return { revision: cupSnapshotRevision(snapshotFromDraft(draft)), rounds: await prepareDraftCupCourses(draft) }
}

/** Read genuine verifier evidence only; metadata edits never mint a certificate.
 * Current physics and the exact round/course digest are mandatory for every source. */
export async function readDraftRoundCertificate(config: ApiConfig, draft: CupDraft, identity: PracticeCertificateIdentity,
  sources = draftCertificationSources(draft)) {
  for (const candidate of [identity, ...sources.map(source => ({ ...identity, ...source }))]) {
    const certificate = await readPracticeCertificate(config, candidate)
    if (certificate && matchesPracticeCalibration(draft.definition.calibration, identity.roundIndex, certificate)) return certificate
  }
  return null
}

/** Admin identity comes from configuration, never from a browser-provided subject.
 * Only certificates committed by the verifier processor can satisfy this gate. */
export async function readDraftCertification(config: ApiConfig, draft: CupDraft, target?: CertificationTarget) {
  const { revision, rounds } = target ?? await targetFromDraft(draft)
  const userId = configuredAdminOwner().subject
  const version = await physicsVersion()
  const sources = draftCertificationSources(draft)
  const certificates = await Promise.all(rounds.map((round, roundIndex) => readDraftRoundCertificate(config, draft, {
    userId, draftId: draft.id, revision, physicsVersion: version, roundIndex, courseDigest: round.contentDigest,
  }, sources)))
  return { physicsVersion: version, complete: certificates.length === draft.tracks.length && certificates.length > 0 && certificates.every(Boolean),
    courseDigests: rounds.map(round => round.contentDigest),
    rounds: certificates.map(certificate => certificate ? {
      timeMicros: certificate.timeMicros, verificationMs: certificate.verificationMs,
      ticks: certificate.ticks, proofBytes: certificate.proofBytes,
      ...(certificate.driftPoints === undefined ? {} : { driftPoints: certificate.driftPoints }),
    } : null) }
}
