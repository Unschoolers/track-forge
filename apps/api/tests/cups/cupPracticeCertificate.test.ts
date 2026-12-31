import { expect, it } from 'vitest'
import { certificateDocument, certificateIdentity, matchPracticeCertificate } from '../../src/cups/cupPracticeCertificate.js'
import { newPracticeProofJob } from '../../src/cups/cupPracticeProofStore.js'
import { digest } from '../../src/tracks/trackBackup.js'
import type { RaceProofSession } from '../../src/verification/replayVerification.js'

const session: RaceProofSession = { userId: '111', sessionId: '11111111-1111-4111-8111-111111111111',
  trackId: digest('track'), revision: digest('course'), physicsVersion: digest('physics'),
  issuedAt: 1, expiresAt: 900001, setup: { car: 'blue', laps: 1, seed: 1, cup: {
    attemptId: '22222222-2222-4222-8222-222222222222', revision: digest('manifest'), roundIndex: 2, lighting: 'day', weather: 'clear' } } }
const draftId = digest('draft')
const raw = JSON.stringify({ version: 1, sessionId: session.sessionId, controls: [[60, 0, 1, 0, 0]] })
const job = newPracticeProofJob(draftId, session, 0, 1)
const certified = { ...job, submission: { raw, fingerprint: digest(raw), receivedAt: 1001,
  receipt: { timeMicros: 1_000_000, proofHash: digest('proof'), verificationMs: 50 } } }

it('retains only verified bounded evidence and rejects stale revision, physics or course', () => {
  const identity = certificateIdentity(draftId, session)
  const certificate = certificateDocument(certified)
  expect(certificate).toMatchObject({ roundIndex: 2, ticks: 60, proofBytes: Buffer.byteLength(raw), verificationMs: 50 })
  expect(certificate).not.toHaveProperty('raw')
  expect(matchPracticeCertificate(certificate, identity)).toMatchObject({ timeMicros: 1_000_000 })
  expect(matchPracticeCertificate(certificate, { ...identity, revision: digest('changed') })).toBeNull()
  expect(matchPracticeCertificate(certificate, { ...identity, physicsVersion: digest('changed') })).toBeNull()
  expect(matchPracticeCertificate(certificate, { ...identity, courseDigest: digest('changed') })).toBeNull()
  expect(() => matchPracticeCertificate(certificate, { ...identity, userId: '222' })).toThrow()
  expect(() => certificateDocument(job)).toThrow()
})

it.each([0, 300_000_001, Number.NaN])('refuses to create an unreadable certificate with time %s', timeMicros => {
  expect(() => certificateDocument({ ...certified, submission: { ...certified.submission,
    receipt: { ...certified.submission.receipt, timeMicros } } })).toThrow('Invalid practice certificate metrics.')
})

it('accepts the exact time ceiling and refuses invalid latency before writing', () => {
  const identity = certificateIdentity(draftId, session)
  const maximum = certificateDocument({ ...certified, submission: { ...certified.submission,
    receipt: { ...certified.submission.receipt, timeMicros: 300_000_000 } } })
  expect(matchPracticeCertificate(maximum, identity)?.timeMicros).toBe(300_000_000)
  expect(() => certificateDocument({ ...certified, submission: { ...certified.submission,
    receipt: { ...certified.submission.receipt, verificationMs: -1 } } })).toThrow('Invalid practice certificate metrics.')
})

it('retains separate edited drafts but supersedes obsolete physics within a draft round', () => {
  const original = certificateDocument(certified)
  const edited = certificateDocument({ ...certified, draftId: digest('edited draft') })
  expect(edited.id).not.toBe(original.id)
  const upgradedSession = { ...session, physicsVersion: digest('new physics') }
  const upgraded = certificateDocument({ ...certified, session: upgradedSession })
  expect(upgraded.id).toBe(original.id)
  expect(matchPracticeCertificate(original, certificateIdentity(draftId, upgradedSession))).toBeNull()
  expect(matchPracticeCertificate(upgraded, certificateIdentity(draftId, upgradedSession))).not.toBeNull()
})

it('preserves verified Drift points and refuses mismatched or unconfigured evidence', () => {
  const cup = session.setup.cup
  if (!cup) throw new Error('Missing Cup round')
  const driftSession = { ...session, setup: { ...session.setup, cup: { ...cup, roundIndex: 1, driftSeconds: 40 } } }
  const calibration = { raceMicros: 12_000_000, driftPoints: 700, driftSeconds: 40 }
  const submission = { ...certified.submission, receipt: { ...certified.submission.receipt, driftPoints: 700 } }
  const calibrated = { ...certified, session: driftSession, calibration, submission }
  const identity = certificateIdentity(draftId, driftSession)
  expect(matchPracticeCertificate(certificateDocument(calibrated), identity)).toMatchObject({ driftPoints: 700 })
  expect(() => certificateDocument({ ...calibrated, submission: certified.submission })).toThrow('Invalid practice certificate')
  expect(() => certificateDocument({ ...calibrated, calibration: { ...calibration, driftPoints: 701 } })).toThrow('Invalid practice certificate')
  expect(() => certificateDocument({ ...certified, submission })).toThrow('Invalid practice certificate')
})

// Exact production bundle digests from the reviewed cosmetic-only registry change.
const previousVerifier = 'b5696474481cfa7cd356f90c30a9a2287c70eb1d4f60ba786b380655ebd82de5'
const cosmeticVerifier = '5fd028fe82d72e494540debe340d4a41b4ec20b25be8ef3027b9284781265d94'

it('preserves completed certificates across the reviewed cosmetic-only deployment without rewriting provenance', () => {
  const oldSession = { ...session, physicsVersion: previousVerifier }
  const certificate = certificateDocument({ ...certified, session: oldSession })
  const identity = { ...certificateIdentity(draftId, oldSession), physicsVersion: cosmeticVerifier }
  expect(matchPracticeCertificate(certificate, identity)).toMatchObject({
    physicsVersion: previousVerifier, timeMicros: certificate.timeMicros, proofHash: certificate.proofHash,
  })
  expect(matchPracticeCertificate(certificate, { ...identity, revision: digest('changed revision') })).toBeNull()
  expect(matchPracticeCertificate(certificate, { ...identity, courseDigest: digest('changed course') })).toBeNull()
  expect(matchPracticeCertificate(certificate, { ...identity, physicsVersion: digest('future verifier') })).toBeNull()
  const currentCertificate = certificateDocument({ ...certified, session: { ...session, physicsVersion: cosmeticVerifier } })
  expect(matchPracticeCertificate(currentCertificate, { ...identity, physicsVersion: previousVerifier })).toBeNull()
})
