import { RankedProofTiming } from '../../src/racing/rankedProofTiming.js'
import { expect, it, vi } from 'vitest'
import { HttpError } from '../../src/http/httpError.js'
import { PublicRankedRace } from '../../src/racing/publicRankedRace.js'
import { RaceProofSessions, type RaceProofLedger, type RaceProofLedgerStore } from '../../src/racing/raceProofLedger.js'
import { ReservedReplayVerifier } from '../../src/verification/raceVerifier.js'
import { ReplayProofRejected } from '../../src/verification/replayErrors.js'
import { decodeRaceProof, raceProofHash, type RaceProofSession } from '../../src/verification/replayVerification.js'
import type { ReplayWorkerRequest, VerifiedProof } from '../../src/verification/replayWorker.js'
import { digest } from '../../src/tracks/trackBackup.js'
import { leaderboardIdentity } from '../../src/racing/rankedIdentity.js'

const started = Date.UTC(2026, 11, 6, 12)
const trackId = digest('public track')
const content = 'immutable track content'
const revision = digest(content)
const session: RaceProofSession = {
  sessionId: 'b21e4d60-4cb9-4da5-9dcb-2bd776086e55', userId: '111', trackId, revision,
  physicsVersion: digest('physics'), issuedAt: started, expiresAt: started + 900_000,
  setup: { car: 'blue', laps: 1, seed: 7 },
}
const raw = JSON.stringify({ version: 1, sessionId: session.sessionId, controls: [[120, 0, 1, 0, 0]] })
function verified(request: ReplayWorkerRequest): VerifiedProof {
  return {
    sessionId: request.session.sessionId, userId: request.userId, finishedAt: request.receivedAt,
    category: { trackId, revision, physicsVersion: session.physicsVersion, car: 'blue', laps: 1,
      mode: 'time-trial', difficulty: 'normal', build: 'stock', routeKind: 'point-to-point', direction: 'forward' },
    timeMicros: 2_000_000, proofHash: raceProofHash(request.session, decodeRaceProof(request.session.sessionId, request.raw).controls),
    frames: [{ t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
      { t: 2, x: 100, y: 0, angle: 0, z: 0, structureRunId: null }],
  }
}
function fixture() {
  let row: { ledger: RaceProofLedger; etag: string } | null = null
  let version = 0, time = started
  const persist: RaceProofLedgerStore['write'] = async (ledger, etag) => {
    if (row?.etag !== etag) return false
    row = { ledger: structuredClone(ledger), etag: String(++version) }
    return true
  }
  const write = vi.fn(persist)
  const store: RaceProofLedgerStore = {
    async read(userId) { return structuredClone(row?.ledger.userId === userId ? row : null) },
    write,
  }
  const sessions = new RaceProofSessions(store)
  const authorize = vi.fn(async () => ({ content }))
  const verify = vi.fn(async (request: ReplayWorkerRequest) => verified(request))
  const workers = new ReservedReplayVerifier({ verify })
  const commit = vi.fn(async (_result: VerifiedProof, _now: number) => {})
  const createSession = vi.fn(async () => session)
  const service = new PublicRankedRace({ sessions, authorize, workers, commit, createSession, now: () => time })
  return { service, sessions, authorize, verify, workers, commit, createSession, write, persist,
    readLedger: () => row?.ledger, setTime: (next: number) => { time = next } }
}

it('authorizes before issuing and commits only the worker result; a retry reads its receipt', async () => {
  const { service, authorize, verify, commit, createSession, setTime } = fixture()
  const issued = await service.issue('111', trackId, revision, 'blue')
  expect(issued).not.toHaveProperty('userId')
  expect(createSession).toHaveBeenCalledWith('111', trackId, revision, { car: 'blue', laps: 1 }, started)
  setTime(started + 3000)
  const timing = new RankedProofTiming()
  const receipt = await service.submit('111', session.sessionId, raw, timing)
  const stages = timing.headers()['Server-Timing'].split(', ').map(part => part.split(';')[0])
  expect(stages.sort()).toEqual(['ranked-authorize', 'ranked-claim', 'ranked-ledger', 'ranked-save', 'ranked-slot', 'ranked-verify'])
  const result = verified({ session, userId: '111', content, raw, receivedAt: started + 3000 })
  expect(receipt).toEqual({ leaderboardId: leaderboardIdentity(result.category), timeMicros: 2_000_000 })
  expect(commit).toHaveBeenCalledExactlyOnceWith(result, started + 3000)
  expect(authorize).toHaveBeenCalledTimes(2)
  setTime(started + 4000)
  const duplicate = new RankedProofTiming()
  expect(await service.submit('111', session.sessionId, raw, duplicate)).toEqual(receipt)
  expect(duplicate.headers()['Server-Timing']).toMatch(/^ranked-ledger;dur=\d+$/)
  expect(verify).toHaveBeenCalledTimes(1)
  expect(commit).toHaveBeenCalledTimes(1)
})

it('does not issue for a denied publication or commit a mismatched worker result', async () => {
  const { service, authorize, createSession, verify, commit, setTime } = fixture()
  authorize.mockRejectedValueOnce(new Error('Publication withdrawn'))
  await expect(service.issue('111', trackId, revision, 'blue')).rejects.toThrow('Publication withdrawn')
  expect(createSession).not.toHaveBeenCalled()
  await service.issue('111', trackId, revision, 'blue')
  setTime(started + 3000)
  verify.mockImplementationOnce(async request => ({ ...verified(request), userId: '222' }))
  await expect(service.submit('111', session.sessionId, raw)).rejects.toThrow('persisted session')
  expect(commit).not.toHaveBeenCalled()
})

it('keeps the original receipt timestamp across transient commit failure and retry', async () => {
  const { service, commit, verify, setTime } = fixture()
  await service.issue('111', trackId, revision, 'blue')
  setTime(started + 3000)
  commit.mockRejectedValueOnce(new Error('Record store unavailable'))
  await expect(service.submit('111', session.sessionId, raw)).rejects.toThrow('Record store unavailable')
  setTime(started + 63_000)
  await expect(service.submit('111', session.sessionId, raw)).resolves.toMatchObject({ timeMicros: 2_000_000 })
  expect(verify.mock.calls.map(([request]) => request.receivedAt)).toEqual([started + 3000, started + 3000])
  expect(commit.mock.calls[0]?.[0]).toEqual(commit.mock.calls[1]?.[0])
})

it('returns the existing receipt after its confirmed write loses the response', async () => {
  const { service, commit, verify, write, persist, readLedger, setTime } = fixture()
  await service.issue('111', trackId, revision, 'blue')
  setTime(started + 3000)
  write.mockImplementationOnce(persist).mockImplementationOnce(async (ledger, etag) => {
    if (!await persist(ledger, etag)) throw new Error('Expected receipt CAS to succeed.')
    throw new Error('Receipt acknowledgement lost.')
  })
  await expect(service.submit('111', session.sessionId, raw)).rejects.toThrow('Receipt acknowledgement lost.')
  const saved = readLedger()?.entries[0]?.submission
  expect(saved?.attempts).toBe(1)
  setTime(started + 4000)
  await expect(service.submit('111', session.sessionId, raw)).resolves.toEqual(saved?.receipt)
  expect(verify).toHaveBeenCalledOnce()
  expect(commit).toHaveBeenCalledOnce()
  expect(write).toHaveBeenCalledTimes(3)
})

it('does not verify an ambiguous claim and recovers the same tape after its lease expires', async () => {
  const { service, commit, verify, write, persist, setTime } = fixture()
  await service.issue('111', trackId, revision, 'blue')
  setTime(started + 3000)
  write.mockImplementationOnce(async (ledger, etag) => {
    if (!await persist(ledger, etag)) throw new Error('Expected claim CAS to succeed.')
    throw new Error('Claim acknowledgement lost.')
  })
  await expect(service.submit('111', session.sessionId, raw)).rejects.toThrow('Claim acknowledgement lost.')
  await expect(service.submit('111', session.sessionId, raw)).rejects.toMatchObject({ reason: 'verification-in-progress' })
  expect(verify).not.toHaveBeenCalled()
  setTime(started + 63_000)
  await expect(service.submit('111', session.sessionId, raw)).resolves.toMatchObject({ timeMicros: 2_000_000 })
  expect(verify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ receivedAt: started + 3000 }))
  expect(commit).toHaveBeenCalledOnce()
})

it('reports temporary worker throttling while the same proof is still eligible and expiry after its lease ends', async () => {
  const { service, verify, commit, setTime } = fixture()
  await service.issue('111', trackId, revision, 'blue')
  setTime(session.expiresAt - 15_000)
  verify.mockRejectedValueOnce(new HttpError(429, 'Worker is busy.'))
  await expect(service.submit('111', session.sessionId, raw)).rejects.toMatchObject({ status: 429, reason: 'verification-busy' })
  setTime(session.expiresAt - 5_000)
  await expect(service.submit('111', session.sessionId, raw)).rejects.toMatchObject({ status: 409, reason: 'verification-in-progress' })
  setTime(session.expiresAt + 45_000)
  await expect(service.submit('111', session.sessionId, raw)).rejects.toMatchObject({ status: 409, reason: 'session-expired' })
  expect(verify).toHaveBeenCalledOnce()
  expect(commit).not.toHaveBeenCalled()
})

it('leaves the ranked proof unclaimed when direct replay jobs fill the pool', async () => {
  const { service, workers, verify, authorize, write, setTime } = fixture()
  await service.issue('111', trackId, revision, 'blue')
  setTime(session.expiresAt - 2000)
  const release = Promise.withResolvers<VerifiedProof>()
  verify.mockReturnValueOnce(release.promise).mockReturnValueOnce(release.promise)
  const input = { session, userId: '111', content, raw, receivedAt: session.expiresAt - 2000 }
  const direct = [workers.verify(input), workers.verify(input)]
  try {
    await expect(service.submit('111', session.sessionId, raw)).rejects.toMatchObject({ status: 429, reason: 'verification-busy' })
    expect(write).toHaveBeenCalledOnce()
    expect(authorize).toHaveBeenCalledTimes(2)
  } finally {
    release.resolve(verified(input))
    await Promise.all(direct)
  }
  setTime(session.expiresAt - 1000)
  await expect(service.submit('111', session.sessionId, raw)).resolves.toMatchObject({ timeMicros: 2_000_000 })
  expect(verify).toHaveBeenLastCalledWith({ ...input, receivedAt: session.expiresAt - 1000 })
})

it('serves an exact completed receipt even when both replay slots are busy', async () => {
  const { service, workers, verify, authorize, commit, write, setTime } = fixture()
  await service.issue('111', trackId, revision, 'blue')
  setTime(started + 3000)
  const receipt = await service.submit('111', session.sessionId, raw)
  const release = Promise.withResolvers<VerifiedProof>()
  verify.mockReturnValueOnce(release.promise).mockReturnValueOnce(release.promise)
  const input = { session, userId: '111', content, raw, receivedAt: started + 3000 }
  const direct = [workers.verify(input), workers.verify(input)]
  try {
    setTime(session.expiresAt + 1000)
    await expect(service.submit('111', session.sessionId, raw)).resolves.toEqual(receipt)
    await expect(service.submit('111', session.sessionId, raw.replace('120', '121')))
      .rejects.toMatchObject({ status: 409, reason: 'proof-mismatch' })
    expect(authorize).toHaveBeenCalledTimes(2)
    expect(commit).toHaveBeenCalledOnce()
    expect(write).toHaveBeenCalledTimes(3)
    expect(verify).toHaveBeenCalledTimes(3)
  } finally {
    release.resolve(verified(input))
    await Promise.all(direct)
  }
})

it('keeps verifier slots available during authorization and honors a proof received before expiry', async () => {
  const { service, workers, verify, authorize, readLedger, setTime } = fixture()
  await service.issue('111', trackId, revision, 'blue')
  const receivedAt = session.expiresAt - 2000
  setTime(receivedAt)
  const authEntered = Promise.withResolvers<void>()
  const auth = Promise.withResolvers<{ content: string }>()
  authorize.mockImplementationOnce(() => { authEntered.resolve(); return auth.promise })
  const ranked = service.submit('111', session.sessionId, raw)
  await authEntered.promise
  const release = Promise.withResolvers<VerifiedProof>()
  verify.mockReturnValueOnce(release.promise).mockReturnValueOnce(release.promise)
  const input = { session, userId: '111', content, raw, receivedAt }
  const direct = [workers.verify(input), workers.verify(input)]
  try {
    await expect(workers.verify(input)).rejects.toMatchObject({ status: 429 })
    expect(readLedger()?.entries[0]?.submission).toBeUndefined()
    setTime(session.expiresAt + 1000)
  } finally {
    release.resolve(verified(input))
    await Promise.all(direct)
    auth.resolve({ content })
  }
  await expect(ranked).resolves.toMatchObject({ timeMicros: 2_000_000 })
  expect(verify).toHaveBeenLastCalledWith(input)
})

it.each([['same', 'verification-in-progress'], ['changed', 'proof-mismatch']])('revalidates a %s tape after a competing CAS wins', async (tape, reason) => {
  const { service, verify, authorize, commit, readLedger, setTime } = fixture()
  await service.issue('111', trackId, revision, 'blue')
  setTime(started + 3000)
  const authEntered = Promise.withResolvers<void>()
  const auth = Promise.withResolvers<{ content: string }>()
  authorize.mockImplementationOnce(() => { authEntered.resolve(); return auth.promise })
  const competitor = service.submit('111', session.sessionId, tape === 'same' ? raw : raw.replace('120', '121'))
  const rejected = expect(competitor).rejects.toMatchObject({ status: 409, reason })
  await authEntered.promise
  const verifierEntered = Promise.withResolvers<ReplayWorkerRequest>()
  const release = Promise.withResolvers<VerifiedProof>()
  verify.mockImplementationOnce(request => { verifierEntered.resolve(request); return release.promise })
  const winner = service.submit('111', session.sessionId, raw)
  const request = await verifierEntered.promise
  try {
    auth.resolve({ content })
    await rejected
    expect(readLedger()?.entries[0]?.submission?.attempts).toBe(1)
    expect(verify).toHaveBeenCalledOnce()
  } finally {
    release.resolve(verified(request))
    await winner
  }
  expect(commit).toHaveBeenCalledOnce()
})

it('retries a stale CAS without overwriting a newly issued session', async () => {
  const { service, sessions, authorize, verify, readLedger, setTime } = fixture()
  await service.issue('111', trackId, revision, 'blue')
  const receivedAt = started + 3000
  setTime(receivedAt)
  const authEntered = Promise.withResolvers<void>()
  const auth = Promise.withResolvers<{ content: string }>()
  authorize.mockImplementationOnce(() => { authEntered.resolve(); return auth.promise })
  const ranked = service.submit('111', session.sessionId, raw)
  await authEntered.promise
  const second = { ...session, sessionId: 'c21e4d60-4cb9-4da5-9dcb-2bd776086e55', issuedAt: receivedAt, expiresAt: session.expiresAt + 3000 }
  try { await sessions.issue(second, receivedAt) }
  finally { auth.resolve({ content }) }
  await expect(ranked).resolves.toMatchObject({ timeMicros: 2_000_000 })
  expect(readLedger()?.entries).toEqual([
    expect.objectContaining({ session, submission: expect.objectContaining({ attempts: 1, receivedAt }) }),
    { session: second },
  ])
  expect(verify).toHaveBeenCalledOnce()
})

it('shares ranked reservation capacity with direct replay jobs and releases it before record commit', async () => {
  const { service, workers, verify, commit } = fixture()
  await service.issue('111', trackId, revision, 'blue')
  const input = { session, userId: '111', content, raw, receivedAt: started }
  const result = verified(input)
  const enteredVerifier = Promise.withResolvers<void>()
  const releaseRanked = Promise.withResolvers<VerifiedProof>()
  const releaseDirect = Promise.withResolvers<VerifiedProof>()
  const enteredCommit = Promise.withResolvers<void>()
  const releaseCommit = Promise.withResolvers<void>()
  verify.mockImplementationOnce(() => {
    enteredVerifier.resolve()
    return releaseRanked.promise
  }).mockReturnValueOnce(releaseDirect.promise)
  commit.mockImplementationOnce(async () => {
    enteredCommit.resolve()
    await releaseCommit.promise
  })
  const ranked = service.submit('111', session.sessionId, raw)
  await enteredVerifier.promise
  const direct = workers.verify(input)
  try {
    await expect(workers.verify(input)).rejects.toMatchObject({ status: 429 })
    releaseRanked.resolve(result)
    await enteredCommit.promise
    await expect(workers.verify(input)).resolves.toEqual(result)
  } finally {
    releaseRanked.resolve(result)
    releaseDirect.resolve(result)
    releaseCommit.resolve()
    await Promise.all([ranked, direct])
  }
})

it('closes a definitively rejected proof but leaves infrastructure failures retryable', async () => {
  const { service, verify, commit, setTime } = fixture()
  await service.issue('111', trackId, revision, 'blue')
  setTime(started + 3000)
  verify.mockRejectedValueOnce(new Error('Worker crashed'))
  await expect(service.submit('111', session.sessionId, raw)).rejects.toThrow('Worker crashed')
  setTime(started + 63_000)
  verify.mockRejectedValueOnce(new ReplayProofRejected('Replay ended before finish.'))
  await expect(service.submit('111', session.sessionId, raw)).rejects.toMatchObject({ status: 400, reason: 'proof-rejected' })
  setTime(started + 124_000)
  await expect(service.submit('111', session.sessionId, raw)).rejects.toMatchObject({ status: 409, reason: 'proof-rejected' })
  expect(commit).not.toHaveBeenCalled()
})

it('rejects a worker result bound to different driving inputs before committing a record', async () => {
  const { service, verify, commit, setTime } = fixture()
  await service.issue('111', trackId, revision, 'blue')
  setTime(started + 3000)
  verify.mockImplementationOnce(async request => ({
    ...verified(request),
    proofHash: raceProofHash(request.session, [[120, 0.5, 1, 0, 0]]),
  }))
  await expect(service.submit('111', session.sessionId, raw)).rejects.toThrow('persisted session')
  expect(commit).not.toHaveBeenCalled()
})

it('accepts equivalent run-length segmentation at the worker boundary', async () => {
  const { service, verify, commit, setTime } = fixture()
  await service.issue('111', trackId, revision, 'blue')
  setTime(started + 3000)
  verify.mockImplementationOnce(async request => ({
    ...verified(request),
    proofHash: raceProofHash(request.session, [[120, 0, 1, 0, 0]]),
  }))
  const segmented = JSON.stringify({ version: 1, sessionId: session.sessionId,
    controls: [[60, 0, 1, 0, 0], [60, 0, 1, 0, 0]] })
  await expect(service.submit('111', session.sessionId, segmented)).resolves.toMatchObject({ timeMicros: 2_000_000 })
  expect(commit).toHaveBeenCalledTimes(1)
})
