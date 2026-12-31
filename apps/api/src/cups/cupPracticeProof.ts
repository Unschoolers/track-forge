import { randomUUID } from 'node:crypto'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import type { ApiConfig } from '../infrastructure/config.js'
import type { CupDraft } from '../admin/cups/adminCupDrafts.js'
import { privatePracticeCourse, snapshotFromDraft } from '../admin/cups/adminCupPublicationPreview.js'
import { cupSnapshotRevision } from './historicalCupManifest.js'
import { certificateIdentity } from './cupPracticeCertificate.js'
import { readDraftRoundCertificate } from '../admin/cups/adminCupCertification.js'
import { frozenCupAttemptRound } from './cupAttempt.js'
import { createRaceProofSession, decodeRaceProof, isStudioLineSession, physicsVersion,
  studioLineTrackId, type RaceProofSession } from '../verification/replayVerification.js'
import { REPLAY_VERSION } from '../verification/replayContract.js'
import { digest } from '../tracks/trackBackup.js'
import { raceVerifier } from '../verification/raceVerifier.js'
import { changePracticeProof, cosmosPracticeProofStore, MAX_PRACTICE_ISSUES_PER_DAY, newPracticeProofJob,
  practiceProofRef, readPracticeProofCourse, requirePracticeProof, type PracticeProofJob, type PracticeProofRef, type PracticeProofStore } from './cupPracticeProofStore.js'
import { CupPracticeProofProcessor, inlinePracticeProofDispatcher, type PracticeProofDispatcher } from './cupPracticeProofProcessor.js'
import { practiceProofPending } from './cupPracticeProofTypes.js'
import type { MixedCupCalibration } from '../../../../src/domain/race/mixedCup.js'

type PracticeSource = 'game' | 'studio'
interface StudioRound { readonly roundIndex: number; readonly source: 'studio' }

const DAY_MS = 86_400_000
function matchesPracticeRound(job: PracticeProofJob, draftId: string, session: RaceProofSession): boolean {
  return job.draftId === draftId && job.session.setup.cup?.roundIndex === session.setup.cup?.roundIndex
}
function matchesCertificateIdentity(job: PracticeProofJob, draftId: string, session: RaceProofSession): boolean {
  return matchesPracticeRound(job, draftId, session) && job.session.physicsVersion === session.physicsVersion &&
    job.session.revision === session.revision && job.session.setup.cup?.revision === session.setup.cup?.revision
}
function reusableSession(job: PracticeProofJob, draftId: string, session: RaceProofSession): boolean {
  // Retirement is terminal even if the original physics build is restored.
  if (job.submission?.retiredAt !== undefined || !matchesCertificateIdentity(job, draftId, session)) return false
  // A terminal receipt with metrics was committed atomically with its certificate.
  // Legacy receipts without metrics still require one new certified run.
  if (job.submission?.receipt?.verificationMs !== undefined) return true
  return !job.submission && job.session.trackId === session.trackId && job.session.expiresAt > session.issuedAt
}
function protectedIssuedSession(job: PracticeProofJob | undefined, now: number, preserveIssued: boolean): boolean {
  return preserveIssued && Boolean(job && !job.submission && job.session.expiresAt > now)
}
function view(job: PracticeProofJob) {
  const s = job.submission
  if (s?.retiredAt !== undefined) throw new HttpError(HTTP_STATUS.conflict, 'Private practice proof retired. Start a new certification race.')
  if (s?.receipt) return { status: 'verified' as const, ...s.receipt, physicsVersion: job.session.physicsVersion }
  if (s?.rejected) return { status: 'rejected' as const }
  if (s) return { status: 'pending' as const }
  const { sessionId, trackId, revision, physicsVersion, setup, issuedAt, expiresAt } = job.session
  return { status: 'issued' as const, session: { sessionId, trackId, revision, physicsVersion, setup, issuedAt, expiresAt } }
}
export class CupPracticeProofService {
  constructor(private readonly store: PracticeProofStore, private readonly dispatcher: PracticeProofDispatcher) {}

  async start(draftId: string, session: RaceProofSession, content: string, preserveIssued = false, calibration?: MixedCupCalibration) {
    const day = Math.floor(session.issuedAt / DAY_MS)
    const job = await changePracticeProof(this.store, session.userId, current => {
      if (current && current.day > day) throw new Error('Practice proof clock moved backwards.')
      if (current && practiceProofPending(current)) {
        if (!matchesPracticeRound(current, draftId, session))
          throw new HttpError(HTTP_STATUS.conflict, 'Recover the pending draft first.')
        return { result: current }
      }
      if (current && reusableSession(current, draftId, session))
        return { result: current }
      // Check within the same CAS mutation that issues the next job. An admin
      // automation must not supersede a live manual session, even on a retry.
      if (protectedIssuedSession(current, session.issuedAt, preserveIssued))
        throw new HttpError(HTTP_STATUS.conflict, 'An unexpired practice session is already issued. Finish it or wait for it to expire.')
      const count = current?.day === day ? current.issuedCount + 1 : 1
      if (count > MAX_PRACTICE_ISSUES_PER_DAY) throw new HttpError(HTTP_STATUS.tooManyRequests, 'Practice certification quota reached.')
      const next = newPracticeProofJob(draftId, session, day, count, calibration)
      return { next, result: next, content }
    })
    return this.dispatch(job)
  }

  async resume(userId: string, draftId: string, round?: number) {
    const current = (await this.store.read(userId))?.job
    if (current?.draftId !== draftId || !current.submission || current.submission.rejected || current.submission.retiredAt !== undefined) return null
    if (round !== undefined && current.session.setup.cup?.roundIndex !== round) return null
    if (current.submission.receipt && current.session.physicsVersion !== await physicsVersion()) return null
    return this.dispatch(current)
  }

  async submit(ref: PracticeProofRef, raw: string, now: number, source: PracticeSource = 'game') {
    let canonical: string
    try {
      const { controls } = decodeRaceProof(ref.sessionId, raw)
      canonical = JSON.stringify({ version: REPLAY_VERSION, sessionId: ref.sessionId, controls })
    } catch {
      throw new HttpError(HTTP_STATUS.badRequest, 'Invalid practice proof.')
    }
    const fingerprint = digest(canonical)
    const job = await changePracticeProof(this.store, ref.userId, current => {
      const row = requirePracticeProof(current, ref)
      if (source !== 'studio' && isStudioLineSession(row.session))
        throw new HttpError(HTTP_STATUS.conflict, 'Submit this automated line in Cup Studio.')
      if (row.submission?.retiredAt !== undefined) throw new HttpError(HTTP_STATUS.conflict, 'Private practice proof retired. Start a new certification race.')
      if (row.submission) {
        if (row.submission.fingerprint !== fingerprint) throw new HttpError(HTTP_STATUS.conflict, 'Practice proof already submitted.')
        return { result: row }
      }
      if (now < row.session.issuedAt || now >= row.session.expiresAt)
        throw new HttpError(HTTP_STATUS.conflict, 'Practice session expired. Race again.')
      const next = { ...row, submission: { raw: canonical, fingerprint, receivedAt: now } }
      return { next, result: next }
    })
    return this.dispatch(job)
  }

  private async dispatch(job: PracticeProofJob) {
    if (!practiceProofPending(job)) return view(job)
    const ref = practiceProofRef(job)
    await this.dispatcher.dispatch(ref)
    const current = await this.store.read(ref.userId)
    return view(requirePracticeProof(current?.job, ref))
  }
}

async function sessionForDraft(draft: CupDraft, userId: string, now: number, roundIndex: number, studio: boolean) {
  const snapshot = snapshotFromDraft(draft)
  const revision = cupSnapshotRevision(snapshot)
  const course = await privatePracticeCourse(draft, revision, roundIndex)
  const round = frozenCupAttemptRound(course, snapshot, roundIndex)
  // Distinguish live manual and automatic issuance, even on the same round.
  // A completed certificate still belongs to the identical frozen course.
  const trackId = studio ? studioLineTrackId(revision, roundIndex, round.contentDigest)
    : digest(JSON.stringify(['cup-private-practice', draft.id, course.trackId]))
  const session = await createRaceProofSession(userId, trackId,
    round.contentDigest, { car: snapshot.car, laps: round.settings.laps, cup: { attemptId: randomUUID(), revision,
      roundIndex, lighting: round.settings.lighting, weather: round.settings.weather,
      ...(round.driftSeconds === undefined ? {} : { driftSeconds: round.driftSeconds }) } }, now)
  return { session, content: course.content, calibration: snapshot.calibration }
}
export function createPracticeProofProcessor(config: ApiConfig, store: PracticeProofStore) {
  return new CupPracticeProofProcessor({ store,
    course: async ref => {
      const row = requirePracticeProof((await store.read(ref.userId))?.job, ref)
      if (row.session.physicsVersion !== await physicsVersion()) throw new Error('Pending practice requires its original verifier build.')
      return readPracticeProofCourse(config, ref, row.session.revision)
    },
    verify: request => raceVerifier.verify(request) })
}
function service(config: ApiConfig) {
  const store = cosmosPracticeProofStore(config)
  return new CupPracticeProofService(store, inlinePracticeProofDispatcher(createPracticeProofProcessor(config, store)))
}
export async function startPracticeCertification(config: ApiConfig, draft: CupDraft, userId: string, now: number,
  round: number | StudioRound = 0) {
  const roundIndex = typeof round === 'number' ? round : round.roundIndex
  const studio = typeof round !== 'number' && round.source === 'studio'
  const { session, content, calibration } = await sessionForDraft(draft, userId, now, roundIndex, studio)
  const certificate = await readDraftRoundCertificate(config, draft, certificateIdentity(draft.id, session))
  if (certificate) return { status: 'verified' as const, timeMicros: certificate.timeMicros, proofHash: certificate.proofHash,
    ...(certificate.driftPoints === undefined ? {} : { driftPoints: certificate.driftPoints }), physicsVersion: certificate.physicsVersion }
  return service(config).start(draft.id, session, content, studio, calibration)
}
export async function resumePracticeCertification(config: ApiConfig, userId: string, draftId: string, round?: number) {
  return service(config).resume(userId, draftId, round)
}
export async function submitPracticeCertification(config: ApiConfig, ref: PracticeProofRef, raw: unknown, now: number, source: PracticeSource = 'game') {
  if (typeof raw !== 'string') throw new HttpError(HTTP_STATUS.badRequest, 'Invalid practice proof.')
  return service(config).submit(ref, raw, now, source)
}
