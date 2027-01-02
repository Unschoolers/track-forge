import type { RankedProofStore } from '@/application/ports/rankedProofStore'
import type { RankedRecovery } from '@/application/progression/rankedProofDelivery'
import { expect, it, vi } from 'vitest'
import { RankedRaceFlow, type RankedRunStatus } from '@/application/race/rankedRaceFlow'
import { personalHash, type CloudAccount } from '@/application/progression/cloudProgress'
import { CloudHttpError } from '@/application/progression/cloudHttp'
import { RankedProofFailure } from '@/application/progression/rankedProofFailure'
import type { RankedRaceTicket } from '@/application/progression/rankedRaceTransport'
import type { RaceSessionSnapshot } from '@/application/race/raceSession'
import type { ProofCaptureResult } from '@/application/race/proofCapture'
import type { ReplaySetup } from '@/domain/race/replayContract'
import { asTrackId, type Track } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'

const content = 'signed publication fixture'
const track: Track = { ...createStarterTrack(asTrackId('imported'), 1), origin: 'imported', signedSource: content }
const receipt = { leaderboardId: 'd'.repeat(64), timeMicros: 2_000_000 }
async function fixture(recovery?: RankedRecovery) {
  const publication = { trackId: 'a'.repeat(64), revision: await personalHash(content) }
  const ticket: RankedRaceTicket = { owner: '111', accountEpoch: 1, session: { ...publication,
    sessionId: 'b21e4d60-4cb9-4da5-9dcb-2bd776086e55', physicsVersion: 'c'.repeat(64),
    setup: { car: 'blue', laps: 1, seed: 7 }, issuedAt: 1, expiresAt: 900001 } }
  let owner = '111', epoch = 1, open = true
  const issue = vi.fn(async (_request: unknown, _signal?: AbortSignal) => ticket)
  const submit = vi.fn(async (_ticket: RankedRaceTicket, _controls: unknown, _signal?: AbortSignal) => receipt)
  let race: RaceSessionSnapshot = { runId: 0, track: null, setup: null, state: null, standings: [], result: null,
    telemetry: { phase: 'countdown', countdown: 3.7, elapsed: 0, position: 1, vehicleCount: 0, lap: 0, totalLaps: 0 } }
  let capture: ProofCaptureResult | null = null
  const start = vi.fn((selected: Track, setup: ReplaySetup) => {
    race = { ...race, runId: (race.runId ?? 0) + 1, track: selected,
      setup: { car: setup.car, laps: setup.laps, difficulty: 'normal', mode: 'time-trial' }, result: null }
    capture = { status: 'recording' }
  })
  const changed = vi.fn<(status: RankedRunStatus) => void>()
  const flow = new RankedRaceFlow({ snapshot: (): CloudAccount => ({ userId: owner, progress: null }),
    accountEpoch: () => epoch, issueRankedRace: issue, submitRankedRace: submit },
    { snapshot: () => race, startProofCapture: start, proofCaptureResult: () => capture }, changed, recovery)
  const begin = () => flow.begin(track, publication, 'blue', () => open)
  const finish = (next: ProofCaptureResult = { status: 'complete', controls: [[120, 0, 1, 0, 0]] }) => {
    capture = next
    race = { ...race, result: { outcome: 'finished', trackId: track.id, trackName: track.name,
      playerPlace: 1, playerTime: 2, newRecord: true, standings: [], highScores: [] } }
    flow.observe(race)
  }
  return { flow, ticket, publication, issue, submit, start, changed, begin, finish,
    rematch: () => { start(track, ticket.session.setup); flow.observe(race) },
    close: () => { open = false }, switchAccount: () => { owner = '222'; epoch++ } }
}
it('issues against the exact signed revision and requires explicit submission of the completed run', async () => {
  const { flow, begin, issue, start, ticket, publication, finish, submit } = await fixture()
  await begin()
  expect(issue).toHaveBeenCalledWith({ ...publication, car: 'blue' }, expect.any(AbortSignal))
  expect(start).toHaveBeenCalledExactlyOnceWith(track, ticket.session.setup)
  expect(flow.snapshot()).toEqual({ kind: 'running' })
  finish()
  expect(flow.snapshot()).toEqual({ kind: 'ready' })
  expect(submit).not.toHaveBeenCalled()
  await flow.submit()
  expect(submit).toHaveBeenCalledExactlyOnceWith(ticket, [[120, 0, 1, 0, 0]], expect.any(AbortSignal))
  expect(flow.snapshot()).toEqual({ kind: 'verified', receipt })
  await flow.submit()
  expect(submit).toHaveBeenCalledTimes(1)
})
it('rejects the wrong publication before issuing and never starts after navigation or account changes', async () => {
  const { flow, publication, begin, issue, start, close, ticket } = await fixture()
  await flow.begin(track, { ...publication, revision: 'e'.repeat(64) }, 'blue', () => true)
  expect(flow.snapshot()).toMatchObject({ kind: 'failed', retryable: false })
  expect(issue).not.toHaveBeenCalled()
  let resolve!: (value: RankedRaceTicket) => void
  issue.mockImplementationOnce(() => new Promise(done => { resolve = done }))
  const pending = begin()
  await vi.waitFor(() => expect(issue).toHaveBeenCalledOnce())
  close()
  resolve(ticket)
  await pending
  expect(start).not.toHaveBeenCalled()
  expect(flow.snapshot()).toEqual({ kind: 'idle' })
  const other = await fixture()
  let late!: (value: RankedRaceTicket) => void
  other.issue.mockImplementationOnce(() => new Promise(done => { late = done }))
  const switched = other.begin()
  await vi.waitFor(() => expect(other.issue).toHaveBeenCalledOnce())
  other.switchAccount()
  late(other.ticket)
  await switched
  expect(other.start).not.toHaveBeenCalled()
  expect(other.flow.snapshot()).toEqual({ kind: 'idle' })
})
it('retries only the same proof and cancels when the live run changes', async () => {
  const { flow, begin, finish, submit, rematch } = await fixture()
  await begin()
  finish()
  submit.mockRejectedValueOnce(new CloudHttpError('server', 503))
  await flow.submit()
  expect(flow.snapshot()).toMatchObject({ kind: 'failed', retryable: true })
  await flow.submit()
  expect(submit.mock.calls[0]?.slice(0, 2)).toEqual(submit.mock.calls[1]?.slice(0, 2))
  expect(flow.snapshot()).toEqual({ kind: 'verified', receipt })
  rematch()
  expect(flow.snapshot()).toEqual({ kind: 'idle' })
})

it('stops retrying the same proof when the server reports the session has expired', async () => {
  const { flow, begin, finish, submit } = await fixture()
  await begin()
  finish()
  submit.mockRejectedValueOnce(new CloudHttpError('conflict', 409, null, { cause: new RankedProofFailure('verification-in-progress') }))
  await flow.submit()
  expect(flow.snapshot()).toEqual({ kind: 'failed', message: 'Race verification is already in progress.', retryable: true })
  submit.mockRejectedValueOnce(new CloudHttpError('conflict', 409, null, { cause: new RankedProofFailure('session-expired') }))
  await flow.submit()
  expect(submit.mock.calls[0]?.slice(0, 2)).toEqual(submit.mock.calls[1]?.slice(0, 2))
  expect(flow.snapshot()).toEqual({ kind: 'failed', message: 'The race verification session has expired.', retryable: false })
  await flow.submit()
  expect(submit).toHaveBeenCalledTimes(2)
})

it.each([
  ['temporary throttling', new CloudHttpError('throttled', 429, null, { cause: new RankedProofFailure('verification-busy') }), true],
  ['infrastructure throttling', new CloudHttpError('throttled', 429), true],
  ['exhausted attempts', new CloudHttpError('throttled', 429, null, { cause: new RankedProofFailure('attempts-exhausted') }), false],
  ['a rejected proof', new CloudHttpError('conflict', 409, null, { cause: new RankedProofFailure('proof-rejected') }), false],
  ['record contention', new CloudHttpError('conflict', 409, null, { cause: new RankedProofFailure('verification-contention') }), true],
  ['an unspecified conflict', new CloudHttpError('conflict', 409), false],
] as const)('classifies %s after submitting a completed capture', async (_case, error, retryable) => {
  const { flow, begin, finish, submit } = await fixture()
  await begin()
  finish()
  submit.mockRejectedValueOnce(error)
  await flow.submit()
  expect(flow.snapshot()).toMatchObject({ kind: 'failed', retryable })
})
it('does not submit an incomplete capture or apply a delayed receipt to a different race', async () => {
  const failed = await fixture()
  await failed.begin()
  failed.finish({ status: 'unavailable', reason: 'Proof budget exceeded.' })
  await failed.flow.submit()
  expect(failed.submit).not.toHaveBeenCalled()
  expect(failed.flow.snapshot()).toMatchObject({ kind: 'failed', retryable: false })
  const { flow, begin, finish, submit, rematch } = await fixture()
  await begin()
  finish()
  let resolve!: (value: typeof receipt) => void
  submit.mockImplementationOnce(() => new Promise(done => { resolve = done }))
  const pending = flow.submit()
  rematch()
  resolve(receipt)
  await pending
  expect(flow.snapshot()).toEqual({ kind: 'idle' })
})

it('backs up the exact owned track before capture and retains only its current verified reference', async () => {
  const ownedTrack: Track = { ...createStarterTrack(asTrackId('owned-track'), 1), origin: 'local',
    creator: { id: '111', name: 'Owner' } }
  const source = 'exact signed owned snapshot'
  const publication = { trackId: await personalHash(JSON.stringify(['111', ownedTrack.id])), revision: await personalHash(source) }
  const ticket: RankedRaceTicket = { scope: 'owned', owner: '111', accountEpoch: 1, session: { ...publication,
    sessionId: 'b21e4d60-4cb9-4da5-9dcb-2bd776086e55', physicsVersion: 'c'.repeat(64),
    setup: { car: 'blue', laps: 1, seed: 7 }, issuedAt: 1, expiresAt: 900001 } }
  const backup = vi.fn(async () => ({ ...publication, name: 'Owned', createdAt: 1, bytes: source.length }))
  const issue = vi.fn(async () => ticket)
  const submit = vi.fn(async () => receipt)
  let race: RaceSessionSnapshot = { runId: 0, track: null, setup: null, state: null, standings: [], result: null,
    telemetry: { phase: 'countdown', countdown: 3.7, elapsed: 0, position: 1, vehicleCount: 0, lap: 0, totalLaps: 0 } }
  let capture: ProofCaptureResult | null = null
  const flow = new RankedRaceFlow({ snapshot: (): CloudAccount => ({ userId: '111', progress: null }),
    accountEpoch: () => 1, backupTrack: backup, issueOwnedGhostRace: issue, submitOwnedGhostRace: submit },
    { snapshot: () => race, startProofCapture: (selected, setup) => {
      race = { ...race, runId: 1, track: selected, setup: { car: setup.car, laps: 1, difficulty: 'normal', mode: 'time-trial' } }
      capture = { status: 'recording' }
    }, proofCaptureResult: () => capture }, vi.fn())
  await flow.beginOwned(ownedTrack, source, 'blue', () => true)
  expect(backup).toHaveBeenCalledExactlyOnceWith(source)
  expect(issue).toHaveBeenCalledExactlyOnceWith({ ...publication, car: 'blue' }, expect.any(AbortSignal))
  expect(flow.snapshot().kind).toBe('running')
  expect(flow.verifiedOwnedGhost()).toBeUndefined()
  capture = { status: 'complete', controls: [[120, 0, 1, 0, 0]] }
  race = { ...race, result: { outcome: 'finished', trackId: ownedTrack.id, trackName: ownedTrack.name,
    playerPlace: 1, playerTime: 2, newRecord: true, standings: [], highScores: [] } }
  flow.observe(race)
  await flow.submit()
  expect(flow.verifiedOwnedGhost()).toEqual({ originalContent: source, ticket, receipt })
  flow.cancel()
  expect(flow.verifiedOwnedGhost()).toBeUndefined()
})

it('retains a submitted replay across a rematch without attaching the recovered result to the next run', async () => {
  const store = { save: vi.fn<RankedProofStore['save']>().mockResolvedValue(undefined),
    list: vi.fn<RankedProofStore['list']>().mockResolvedValue([]),
    remove: vi.fn<RankedProofStore['remove']>().mockResolvedValue(undefined) }
  const { flow, begin, finish, submit, rematch, changed } = await fixture({ store, online: () => true })
  await begin()
  finish()
  expect(store.save).not.toHaveBeenCalled()
  expect(submit).not.toHaveBeenCalled()
  vi.useFakeTimers()
  try {
    submit.mockRejectedValueOnce(new CloudHttpError('throttled', 429, Date.now() + 2000))
    await Promise.all([flow.submit(), flow.submit()])
    expect(flow.snapshot()).toEqual({ kind: 'queued' })
    await flow.submit()
    expect(store.save).toHaveBeenCalledOnce()
    expect(submit).toHaveBeenCalledOnce()
    rematch()
    await vi.runAllTimersAsync()
    expect(submit).toHaveBeenCalledTimes(2)
    expect(submit.mock.calls[1]?.slice(0, 2)).toEqual(submit.mock.calls[0]?.slice(0, 2))
    expect(store.remove.mock.calls).toEqual(store.save.mock.calls)
    expect(flow.snapshot()).toEqual({ kind: 'idle' })
    expect(changed).not.toHaveBeenCalledWith(expect.objectContaining({ kind: 'verified' }))
  } finally {
    flow.destroy()
    vi.useRealTimers()
  }
})
