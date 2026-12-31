import { expect, it, vi } from 'vitest'
import { CupPracticeProofService } from '../../src/cups/cupPracticeProof.js'
import type { PracticeProofJob, PracticeProofStore } from '../../src/cups/cupPracticeProofStore.js'
import { digest } from '../../src/tracks/trackBackup.js'
import { studioLineTrackId, type RaceProofSession } from '../../src/verification/replayVerification.js'

vi.mock('../../src/admin/cups/adminCupPublicationPreview.js', () => ({ privatePracticeCourse: vi.fn(), snapshotFromDraft: vi.fn() }))
vi.mock('../../src/cups/historicalCupManifest.js', () => ({ cupSnapshotRevision: vi.fn() }))
vi.mock('../../src/admin/cups/adminCupCertification.js', () => ({ readDraftRoundCertificate: vi.fn() }))
vi.mock('../../src/cups/cupAttempt.js', () => ({ frozenCupAttemptRound: vi.fn() }))
vi.mock('../../src/verification/raceVerifier.js', () => ({ raceVerifier: { verify: vi.fn() } }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/account/accountDeletionStore.js', () => ({ requireAccountNotDeleting: vi.fn() }))
vi.mock('../../src/infrastructure/cosmosErrors.js', () => ({
  isConflictError: vi.fn(), isNotFoundError: vi.fn(), isPreconditionFailedError: vi.fn(), withCosmosRetry: vi.fn(),
}))

const now = Date.UTC(2026, 11, 31)
const content = '{"frozen":"course"}'
const draft = digest('draft')
const otherDraft = digest('other draft')
const session: RaceProofSession = {
  sessionId: '11111111-1111-4111-8111-111111111111', userId: '111', trackId: digest('private practice'),
  revision: digest(content), physicsVersion: digest('physics'), issuedAt: now, expiresAt: now + 900_000,
  setup: { car: 'blue', laps: 1, seed: 1, cup: { attemptId: '22222222-2222-4222-8222-222222222222',
    revision: digest('manifest'), roundIndex: 0, lighting: 'day', weather: 'clear' } },
}
const raw = JSON.stringify({ version: 1, sessionId: session.sessionId, controls: [[1, 0, 1, 0, 0]] })
const ref = { userId: session.userId, draftId: draft, sessionId: session.sessionId }

function retry(offset: number, patch: Partial<RaceProofSession> = {}): RaceProofSession {
  return { ...session, sessionId: '33333333-3333-4333-8333-333333333333', issuedAt: now + offset,
    expiresAt: session.expiresAt + offset, ...patch }
}

function fixture() {
  let row: PracticeProofJob | undefined
  let version = 0
  const store: PracticeProofStore = {
    async read() { return row ? { job: structuredClone(row), etag: String(version) } : null },
    async write(next, etag) {
      if (row ? etag !== String(version) : etag !== undefined) return false
      row = structuredClone(next)
      version++
      return true
    },
  }
  const dispatch = vi.fn(async () => {})
  return { store, service: new CupPracticeProofService(store, { dispatch }), dispatch, job: () => row }
}

it('reuses the identical live session, but rejects another draft or round without spending quota', async () => {
  const f = fixture()
  await f.service.start(draft, session, content)
  expect(await f.service.start(draft, retry(1_000), content, true)).toMatchObject({ status: 'issued', session: { sessionId: session.sessionId } })
  await expect(f.service.start(otherDraft, retry(1_000), content, true)).rejects.toMatchObject({ status: 409 })
  const cup = session.setup.cup
  if (!cup) throw new Error('Missing test round')
  const nextRound = retry(1_000, { setup: { ...session.setup, cup: { ...cup, roundIndex: 1 } } })
  await expect(f.service.start(draft, nextRound, content, true)).rejects.toThrow('unexpired practice session')
  await expect(f.service.start(draft, retry(1_000, { physicsVersion: digest('new physics') }), content, true)).rejects.toMatchObject({ status: 409 })
  expect(f.job()).toMatchObject({ draftId: draft, session, issuedCount: 1 })
})

it('checks preservation on the actual CAS retry after concurrent manual issuance', async () => {
  const f = fixture()
  vi.spyOn(f.store, 'write').mockImplementationOnce(async () => {
    // The automation's initial read found nothing. A manual request wins
    // the race before its CAS; retry must see and protect that issued job.
    await f.service.start(draft, session, content)
    return false
  })
  await expect(f.service.start(otherDraft, retry(1_000), content, true)).rejects.toMatchObject({ status: 409 })
  expect(f.job()).toMatchObject({ draftId: draft, session, issuedCount: 1 })
})

it('allows the protected admin start after the previous session expires and keeps existing manual replacement semantics', async () => {
  const f = fixture()
  await f.service.start(draft, session, content)
  const expired = retry(session.expiresAt - now)
  expect(await f.service.start(otherDraft, expired, content, true)).toMatchObject({ status: 'issued', session: { sessionId: expired.sessionId } })
  expect(f.job()?.issuedCount).toBe(2)
  expect(await f.service.start(draft, retry(expired.issuedAt - now + 1), content)).toMatchObject({ status: 'issued' })
  expect(f.job()).toMatchObject({ draftId: draft, issuedCount: 3 })
})

it('preserves accepted pending proofs regardless of expiry, but allows a terminal rejected or retired job to be superseded', async () => {
  for (const terminal of [{ rejected: true as const }, { retiredAt: now + 2_000 }]) {
    const f = fixture()
    await f.service.start(draft, session, content)
    expect(await f.service.submit(ref, raw, now + 1_000)).toEqual({ status: 'pending' })
    const next = retry(session.expiresAt - now + 1)
    await expect(f.service.start(otherDraft, next, content, true)).rejects.toThrow('pending draft')
    expect(await f.service.start(draft, next, content, true)).toEqual({ status: 'pending' })
    const current = await f.store.read(session.userId)
    if (!current?.job.submission) throw new Error('Missing pending job')
    await f.store.write({ ...current.job, submission: { ...current.job.submission, ...terminal } }, current.etag)
    expect(await f.service.start(otherDraft, next, content, true)).toMatchObject({ status: 'issued' })
    expect(f.job()).toMatchObject({ draftId: otherDraft, issuedCount: 2 })
    expect(f.job()?.submission).toBeUndefined()
  }
})

it('never assigns another round’s pending job to a Studio resume', async () => {
  const f = fixture()
  await f.service.start(draft, session, content)
  await f.service.submit(ref, raw, now + 1_000)
  expect(await f.service.resume(session.userId, draft, 1)).toBeNull()
  expect(await f.service.resume(session.userId, draft, 0)).toEqual({ status: 'pending' })
})

it('does not take over an issued manual session for the same round', async () => {
  const f = fixture()
  await f.service.start(draft, session, content)
  await expect(f.service.start(draft, retry(120, { trackId: digest('studio') }), content, true)).rejects.toMatchObject({ status: 409 })
  expect(f.job()?.session).toEqual(session)
})

it('requires Studio credentials to submit a Studio-issued line, including a retry of the same job', async () => {
  const f = fixture()
  const cup = session.setup.cup
  if (!cup) throw new Error('Missing test round')
  const trackId = studioLineTrackId(cup.revision, cup.roundIndex, session.revision)
  await f.service.start(draft, { ...session, trackId }, content, true)
  await expect(f.service.submit(ref, raw, now)).rejects.toMatchObject({ status: 409 })
  expect(f.job()?.submission).toBeUndefined()
  expect(f.dispatch).not.toHaveBeenCalled()
  expect(await f.service.submit(ref, raw, now, 'studio')).toEqual({ status: 'pending' })
  expect(f.job()?.submission?.receivedAt).toBe(now)
  await expect(f.service.submit(ref, raw, now + 2000)).rejects.toMatchObject({ status: 409 })
})
