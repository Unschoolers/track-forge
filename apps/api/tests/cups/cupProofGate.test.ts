import { randomUUID } from 'node:crypto'
import { VERIFIED_CUP_SCORING } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { readVerifiedLeaderGhost } from '../../src/cups/cupVerifiedLeaderGhost.js'
import { projectVerifiedCupScore } from '../../src/cups/cupVerifiedScoreProjection.js'
import { abandonOfficialCupAttempt, eraseOfficialCupAttempt, retireOfficialCupAttempt } from '../../src/cups/cupOrderedAttemptRetirement.js'
import { UNRANKED_CUP_RETIREMENT, verifiedCupScoreAddress } from '../../src/cups/cupVerifiedScoreRetirement.js'
import { awardWeeklyCupCompletion, registerPodiumCandidate, weeklyBoardPartition } from '../../src/cups/cupPodium.js'
import { beforeEach, expect, it, vi } from 'vitest'
import { weeklyCup, WEEKLY_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { digest } from '../../src/tracks/trackBackup.js'
import { cupSnapshotRevision, historicalCupManifest } from '../../src/cups/historicalCupManifest.js'
import { createCupAttempt, cupRoundAuthorization } from '../../src/cups/cupAttempt.js'
import { stageCupProofAdmission, readCupProofAdmission, cupProofJobId, pendingCupProofFence } from '../../src/cups/cupProofAdmissionStore.js'
import { admitStagedCupProof, releaseResolvedCupProof, requireAdmittedCupProof } from '../../src/cups/cupProofGate.js'
import { finalizeVerifiedCup } from '../../src/cups/cupFinalization.js'
import { readCupLifecycle } from '../../src/cups/cupLifecycleStore.js'
import { readCupManifest, lockCupForResult } from '../../src/cups/weeklyCupManifestStore.js'
import { decodeRaceProof, raceProofHash, type RaceProofSession } from '../../src/verification/replayVerification.js'
import type { ReplayWorkerRequest, VerifiedProof } from '../../src/verification/replayWorker.js'
import { ReplayProofRejected } from '../../src/verification/replayErrors.js'
import { CupVerifiedProofProcessor } from '../../src/cups/cupVerifiedProofProcessor.js'
import { recoverCupProofs } from '../../src/cups/cupVerifiedProofRecovery.js'
import { readVerifiedCupRoundGhost } from '../../src/cups/cupVerifiedRoundStore.js'
import { CUP_PROOF_LEASE_MS, CUP_PROOF_RETRY_MS } from '../../src/cups/cupProofVerification.js'
import { MAX_OFFICIAL_CUP_SESSIONS } from '../../src/cups/cupAttemptLimits.js'
import { issueOrderedCupSession, newOrderedCupAttempt } from '../../src/cups/cupOrderedAttempt.js'
import { changeOrderedCupAttempt, readOrderedCupAttempt, submitOrderedCupProof, commitOrderedCupOutcome, restartCompletedCupAttempt, readArchivedCupAttempt } from '../../src/cups/cupOrderedAttemptStore.js'
import { changeFencedProgress } from '../../src/progression/repository.js'
import { createProgress } from '../../src/progression/progress.js'
import { grantWeeklyCupXp } from '../../src/cups/weeklyCupXp.js'
import { resumeOfficialCupRound } from '../../src/cups/cupOrderedAttemptService.js'

vi.mock('../../src/cups/cupPodium.js', { spy: true })
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/account/accountDeletionStore.js', () => ({ requireAccountNotDeleting: vi.fn() }))
vi.mock('../../src/cups/weeklyCupManifestStore.js', () => ({ readCupManifest: vi.fn(), lockCupForResult: vi.fn() }))
const config = {} as ApiConfig
const week = WEEKLY_CUP_START + 14
const trackId = `official-event-${digest('course')}`
const content = JSON.stringify({ id: trackId, origin: 'seeded', lighting: 'day', routeKind: 'circuit' })
const courses = [{ trackId, content, contentDigest: digest(content) }]
const snapshot = { ...weeklyCup(week), trackIds: [trackId],
  roundSettings: [{ laps: 1, lighting: 'day', weather: 'clear' }] as const }
const revision = cupSnapshotRevision(snapshot)
const manifest = { ...historicalCupManifest(week), snapshot, revision, admission: 'locked' as const, _etag: 'manifest' }
const receivedAt = snapshot.endsAt - 1000
const userId = '111'
type Row = Record<string, unknown> & { id: string; userId: string }
type BatchOperation = { operationType: 'Create'; resourceBody: Row } |
  { operationType: 'Replace'; id: string; ifMatch: string; resourceBody: Row } |
  { operationType: 'Patch'; id: string; ifMatch: string; resourceBody: { condition?: string; operations: { op: string; path: string; value: unknown }[] } }
const rows = new Map<string, Row & { _etag: string }>()
const address = (container: string, partition: string, id: string) => `${container}:${partition}:${id}`
let version = 0
let loseAdmission = false
let loseStage = false
let loseReceipt = false
let loseBatch = false
let loseScore = false
let beforeBatch: (() => void) | undefined
const standings = vi.fn(async () => ({ resources: [100, 200] }))
function save(container: string, row: Row) {
  rows.set(address(container, container === 'records' ? String(row.leaderboardId) : row.userId, row.id), structuredClone({ ...row, _etag: String(++version) }))
}
type BatchResult = { statusCode: number } | { row: Row; verifiesReceipt: boolean }
function preparePatch(previous: Row, op: Extract<BatchOperation, { operationType: 'Patch' }>): BatchResult {
  const patch = op.resourceBody.operations[0]
  if (patch?.op !== 'set') throw new Error('Unexpected owner patch.')
  const field = patch.path.slice(1)
  let verifiesReceipt = false
  if (field === 'verification') {
    const kind = (previous.verification as { kind?: string } | undefined)?.kind
    const expectedKind = op.resourceBody.condition?.includes('kind = "leased"') ? 'leased' : 'verified'
    if (previous.resolution || kind !== expectedKind) return { statusCode: 412 }
    verifiesReceipt = expectedKind === 'leased'
  } else if (field !== 'revision' && field !== 'issuedCount') throw new Error('Unexpected owner patch field.')
  return { row: { ...previous, [field]: patch.value }, verifiesReceipt }
}

function prepareBatchOperation(name: string, owner: string, op: BatchOperation): BatchResult {
  const id = op.operationType === 'Create' ? op.resourceBody.id : op.id
  const previous = rows.get(address(name, owner, id))
  if (op.operationType === 'Create') {
    if (previous) return { statusCode: 409 }
  } else {
    if (!previous || previous._etag !== op.ifMatch) return { statusCode: 412 }
    if (op.operationType === 'Patch') return preparePatch(previous, op)
  }
  if (op.resourceBody.userId !== owner) throw new Error('Cross-partition batch.')
  return { row: op.resourceBody, verifiesReceipt: false }
}

beforeEach(() => {
  rows.clear()
  version = 0
  loseAdmission = false
  loseStage = false
  loseReceipt = false
  loseBatch = false
  loseScore = false
  beforeBatch = undefined
  vi.resetAllMocks()
  vi.mocked(awardWeeklyCupCompletion).mockResolvedValue(100)
  standings.mockResolvedValue({ resources: [100, 200] })
  vi.mocked(readCupManifest).mockResolvedValue(manifest)
  vi.mocked(lockCupForResult).mockResolvedValue(undefined)
  vi.mocked(cosmosContainer).mockImplementation((_config, name) => ({
    items: {
      create: async (row: Row) => {
        if (rows.has(address(name, name === 'records' ? String(row.leaderboardId) : row.userId, row.id))) throw { code: 409 }
        save(name, row)
        if (name === 'records' && loseScore) { loseScore = false; throw new Error('Lost score acknowledgement') }
        if (name === 'players' && loseStage || name === 'inbox' && loseAdmission) {
          loseStage = false; loseAdmission = false
          throw new Error('Lost acknowledgement')
        }
      },
      batch: async (operations: (BatchOperation | { operationType: 'Delete'; id: string })[], owner: string) => {
        const [first, second] = operations
        if (first?.operationType === 'Create' && first.resourceBody.kind === 'session-observation') {
          expect(operations).toHaveLength(2)
          expect(second).toEqual({ operationType: 'Delete', id: first.resourceBody.id })
          expect(name === 'records' ? first.resourceBody.leaderboardId : first.resourceBody.userId).toBe(owner)
          if (rows.has(address(name, owner, first.resourceBody.id))) return { result: [{ statusCode: 409 }, { statusCode: 424 }] }
          return { result: [{ statusCode: 201 }, { statusCode: 204 }], headers: { 'x-ms-session-token': String(++version) } }
        }
        const interrupt = beforeBatch
        beforeBatch = undefined
        interrupt?.()
        const replacements: Row[] = []
        let verifiesReceipt = false
        for (const op of operations) {
          if (op.operationType === 'Delete') throw new Error('Unexpected delete.')
          const result = prepareBatchOperation(name, owner, op)
          if ('statusCode' in result) return { result: [result] }
          replacements.push(result.row)
          verifiesReceipt ||= result.verifiesReceipt
        }
        for (const row of replacements) save(name, row)
        if (loseBatch) { loseBatch = false; throw new Error('Lost batch acknowledgement') }
        if (loseReceipt && verifiesReceipt) {
          loseReceipt = false
          throw new Error('Lost receipt acknowledgement')
        }
        return { result: operations.map(() => ({ statusCode: 200 })) }
      },
      query: (spec: { parameters: { name: string; value: unknown }[] }) => ({
        fetchAll: async () => {
          const params = Object.fromEntries(spec.parameters.map(param => [param.name, param.value]))
          if (params['@kind'] === 'official-cup-proof') return { resources: [...rows.values()].filter(row =>
            row.kind === 'official-cup-proof' && row.userId === params['@user'] && row.week === params['@week']).map(row => row.id) }
          if (params['@kind'] === 'public-content-suspension') return { resources: [] }
          if (params['@kind'] === 'casual-cup-best') return { resources: [...rows.values()].filter(row =>
            row.kind === 'casual-cup-best' && row.car === params['@car']).sort((a, b) => Number(a.timeMs) - Number(b.timeMs)).slice(0, 1) }
          return standings()
        },
      }),
    },
    item: (id: string, partition: string) => ({
      read: async () => {
        const row = rows.get(address(name, partition, id))
        return row ? { resource: structuredClone(row), statusCode: 200 } : { statusCode: 404 }
      },
      replace: async (row: Row, options: { accessCondition: { condition: string } }) => {
        if (rows.get(address(name, partition, id))?._etag !== options.accessCondition.condition) throw { code: 412 }
        save(name, row)
        if (name === 'records' && loseScore) { loseScore = false; throw new Error('Lost score acknowledgement') }
        if (loseReceipt && (row.verification as { kind?: string } | undefined)?.kind === 'verified') {
          loseReceipt = false
          throw new Error('Lost receipt acknowledgement')
        }
      },
    }),
  }) as unknown as ReturnType<typeof cosmosContainer>)
})

function fixture() {
  const attempt = createCupAttempt({ userId, courses, now: receivedAt - 5000, physicsVersion: digest('physics'),
    configuration: { schemaVersion: 1, source: 'published', snapshot, revision } })
  const authorized = cupRoundAuthorization(attempt, { userId, roundIndex: 0, activeWeek: week,
    activeRevision: revision, physicsVersion: attempt.physicsVersion, now: attempt.issuedAt })
  const session: RaceProofSession = { userId, sessionId: '12345678-1234-1234-1234-123456789abc',
    trackId: authorized.trackId, revision: authorized.revision, physicsVersion: attempt.physicsVersion,
    issuedAt: attempt.issuedAt, expiresAt: attempt.issuedAt + 900000, setup: { ...authorized.race, seed: 1 } }
  const raw = JSON.stringify({ version: 1, sessionId: session.sessionId, controls: [[60, 0, 1, 0, 0]] })
  return { attempt, session, raw, receivedAt }
}

it('recovers both ambiguous persistence boundaries, preserves original receipt and rejects changed tape', async () => {
  const input = fixture()
  loseStage = true
  const job = await stageCupProofAdmission(config, input)
  const ref = { userId, jobId: job.id }
  loseAdmission = true
  await expect(admitStagedCupProof(config, ref, () => receivedAt)).resolves.toMatchObject({ id: job.id })
  expect((await readCupLifecycle(config, week))?.state.writers).toHaveLength(1)
  await expect(admitStagedCupProof(config, ref, () => snapshot.endsAt + 1)).resolves.toMatchObject({ receivedAt })
  await expect(requireAdmittedCupProof(config, ref)).resolves.toMatchObject({ fingerprint: job.fingerprint })
  await expect(stageCupProofAdmission(config, { ...input, receivedAt: snapshot.endsAt + 1 })).resolves.toMatchObject({ receivedAt })
  const changed = JSON.stringify({ version: 1, sessionId: input.session.sessionId, controls: [[61, 0, 1, 0, 0]] })
  await expect(stageCupProofAdmission(config, { ...input, raw: changed })).rejects.toMatchObject({ status: 409 })
})

it('never accepts a merely staged proof at cutoff or releases an unresolved accepted proof', async () => {
  const job = await stageCupProofAdmission(config, fixture())
  const ref = { userId, jobId: job.id }
  await expect(admitStagedCupProof(config, ref, () => snapshot.endsAt)).rejects.toMatchObject({ status: 409 })
  await expect(requireAdmittedCupProof(config, ref)).rejects.toMatchObject({ status: 409 })
  await admitStagedCupProof(config, ref, () => receivedAt)
  await expect(releaseResolvedCupProof(config, ref)).rejects.toMatchObject({ status: 409 })
  await expect(finalizeVerifiedCup(config, week, revision, () => snapshot.endsAt)).rejects.toMatchObject({ status: 409 })
  expect(standings).not.toHaveBeenCalled()
  expect((await readCupLifecycle(config, week))?.state.finalization).toMatchObject({ revision, endsAt: snapshot.endsAt })
  // A future fenced processor writes this marker only after durable terminal work.
  save('players', { ...job, resolution: { kind: 'rejected' } })
  await releaseResolvedCupProof(config, ref)
  await releaseResolvedCupProof(config, ref)
  await expect(admitStagedCupProof(config, ref, () => snapshot.endsAt + 1)).resolves.toMatchObject({ resolution: { kind: 'rejected' } })
  expect((await readCupLifecycle(config, week))?.state.writers).toEqual([])
  await expect(finalizeVerifiedCup(config, week, revision, () => snapshot.endsAt)).resolves.toEqual([100, 200])
  standings.mockResolvedValue({ resources: [999] })
  await expect(finalizeVerifiedCup(config, week, revision, () => snapshot.endsAt + 1)).resolves.toEqual([100, 200])
  expect(standings).toHaveBeenCalledTimes(1)
  expect(await readCupProofAdmission(config, ref)).toMatchObject({ receivedAt })
})


async function processorFixture() {
  const input = fixture()
  const job = await stageCupProofAdmission(config, input)
  const ref = { userId, jobId: job.id }
  await admitStagedCupProof(config, ref, () => receivedAt)
  let now = snapshot.endsAt + 1000
  const verify = vi.fn(async (request: ReplayWorkerRequest): Promise<VerifiedProof> => {
    expect(request.receivedAt).toBe(receivedAt)
    expect(request.raw).toBe(job.raw)
    const session = request.session
    return { userId, sessionId: session.sessionId, finishedAt: receivedAt,
      timeMicros: 100_000, proofHash: raceProofHash(session, decodeRaceProof(session.sessionId, request.raw).controls),
      category: { trackId: session.trackId, revision: session.revision, physicsVersion: session.physicsVersion,
        car: session.setup.car, laps: session.setup.laps, mode: 'time-trial', difficulty: 'normal',
        build: 'stock', direction: 'forward', routeKind: 'circuit' },
      frames: [{ t: 0, x: 0, y: 0, z: 0, angle: 0, structureRunId: null },
        { t: 0.1, x: 1, y: 0, z: 0, angle: 0, structureRunId: null }] }
  })
  const processor = new CupVerifiedProofProcessor({ config, course: async () => content, verify, now: () => now })
  return { ref, job, processor, verify, advance: (ms: number) => { now += ms } }
}

it('verifies an admitted proof after cutoff and durably retains ghost and receipt without releasing projection', async () => {
  const { ref, processor, verify } = await processorFixture()
  await Promise.all([processor.process(ref), processor.process(ref)])
  const saved = await readCupProofAdmission(config, ref)
  if (saved?.verification?.kind !== 'verified') throw new Error('Expected a verified receipt.')
  expect(saved.verification.receipt.timeMicros).toBe(100_000)
  expect(JSON.parse(await readVerifiedCupRoundGhost(config, saved, saved.verification.receipt))).toMatchObject({ time: 0.1 })
  expect(saved.resolution).toBeUndefined()
  expect(verify).toHaveBeenCalledOnce()
  expect((await readCupLifecycle(config, week))?.state.writers).toHaveLength(1)
  await expect(finalizeVerifiedCup(config, week, revision, () => snapshot.endsAt)).rejects.toMatchObject({ status: 409 })
  await processor.process(ref)
  expect(verify).toHaveBeenCalledOnce()
})

it('keeps infrastructure failures retryable and recovers the exact proof after cooldown', async () => {
  const { ref, processor, verify, advance } = await processorFixture()
  verify.mockRejectedValueOnce(new Error('Unavailable verifier build'))
  await expect(processor.process(ref)).rejects.toThrow('Unavailable verifier build')
  expect((await readCupProofAdmission(config, ref))?.verification).toMatchObject({ kind: 'retry' })
  await processor.process(ref)
  expect(verify).toHaveBeenCalledOnce()
  advance(CUP_PROOF_RETRY_MS)
  expect((await processor.process(ref)).verification).toMatchObject({ kind: 'verified' })
  expect(verify).toHaveBeenCalledTimes(2)
})

it('retains a rejected proof until its ordered outcome is reconciled, without verifying twice', async () => {
  const { ref, processor, verify } = await processorFixture()
  verify.mockRejectedValueOnce(new ReplayProofRejected('Incomplete race'))
  expect(await processor.process(ref)).toMatchObject({ resolution: { kind: 'rejected' } })
  expect((await readCupLifecycle(config, week))?.state.writers).toHaveLength(1)
  await processor.process(ref)
  expect(verify).toHaveBeenCalledOnce()
  await releaseResolvedCupProof(config, ref)
  expect((await readCupLifecycle(config, week))?.state.writers).toEqual([])
})

it('recovers a lost receipt acknowledgement without re-verifying or dropping the gate', async () => {
  const { ref, processor, verify } = await processorFixture()
  loseReceipt = true
  await expect(processor.process(ref)).rejects.toThrow('Lost receipt acknowledgement')
  expect((await processor.process(ref)).verification).toMatchObject({ kind: 'verified' })
  expect(verify).toHaveBeenCalledOnce()
  expect((await readCupLifecycle(config, week))?.state.writers).toHaveLength(1)
})

it('fences an obsolete worker even when it returns a definitive rejection after takeover', async () => {
  const { ref, processor, verify, advance } = await processorFixture()
  let rejectOld: (error: Error) => void = () => { throw new Error('Missing worker.') }
  let started: () => void = () => {}
  const entered = new Promise<void>(resolve => { started = resolve })
  verify.mockImplementationOnce(() => new Promise<VerifiedProof>((_resolve, reject) => {
    rejectOld = reject
    started()
  }))
  const old = processor.process(ref)
  await entered
  advance(CUP_PROOF_LEASE_MS + 1)
  expect((await processor.process(ref)).verification).toMatchObject({ kind: 'verified' })
  rejectOld(new ReplayProofRejected('Stale result'))
  expect((await old).verification).toMatchObject({ kind: 'verified' })
  expect((await readCupLifecycle(config, week))?.state.writers).toHaveLength(1)
})


it('discovers a verified round whose ordered receipt was not committed before a crash', async () => {
  const { attempt, ref, first, rawFor, processor } = orderedFixture()
  const initial = issueOrderedCupSession(newOrderedCupAttempt(attempt), first, first.issuedAt)
  await changeOrderedCupAttempt(config, ref, async () => initial)
  const job = await submitOrderedCupProof(config, { ...ref, sessionId: first.sessionId, raw: rawFor(first) }, () => receivedAt)
  const jobRef = { userId, jobId: job.id }
  await processor.process(jobRef)
  expect((await readOrderedCupAttempt(config, ref))?.row.pendingJobId).toBe(job.id)
  expect((await readCupProofAdmission(config, jobRef))?.verification).toMatchObject({ kind: 'verified' })
  await expect(recoverCupProofs(config, week, processor, snapshot.endsAt + 1000)).resolves.toBe(1)
  expect((await readOrderedCupAttempt(config, ref))?.row.receipts.map(receipt => receipt.jobId)).toEqual([job.id])
  expect((await readCupLifecycle(config, week))?.state.writers).toEqual([])
  await expect(recoverCupProofs(config, week, processor, snapshot.endsAt + 1000)).resolves.toBe(0)
})

it('reports a missing admitted job rather than silently releasing its reservation', async () => {
  const { ref, processor } = await processorFixture()
  rows.delete(address('players', ref.userId, ref.jobId))
  await expect(recoverCupProofs(config, week, processor, snapshot.endsAt + 1000)).rejects.toThrow('recoveries failed')
  expect((await readCupLifecycle(config, week))?.state.writers).toHaveLength(1)
})


function orderedFixture(verified = false, timeMicros = 100_000) {
  const secondId = `official-event-${digest('second course')}`
  const secondContent = JSON.stringify({ id: secondId, origin: 'seeded', lighting: 'day', routeKind: 'circuit' })
  const lineup = [...courses, { trackId: secondId, content: secondContent, contentDigest: digest(secondContent) }]
  const selected = { ...snapshot, ...(verified ? { scoring: VERIFIED_CUP_SCORING } : {}), trackIds: lineup.map(course => course.trackId),
    roundSettings: [snapshot.roundSettings[0], snapshot.roundSettings[0]] as const }
  const selectedRevision = cupSnapshotRevision(selected)
  vi.mocked(readCupManifest).mockResolvedValue({ ...manifest, snapshot: selected, revision: selectedRevision })
  const attempt = createCupAttempt({ userId, courses: lineup, now: receivedAt - 5000, physicsVersion: digest('physics'),
    configuration: { schemaVersion: 1, source: 'published', snapshot: selected, revision: selectedRevision } })
  const ref = { userId, week }
  function sessionFor(index: number, issuedAt: number): RaceProofSession {
    const auth = cupRoundAuthorization(attempt, { userId, roundIndex: index, activeWeek: week,
      activeRevision: selectedRevision, physicsVersion: attempt.physicsVersion, now: issuedAt })
    return { sessionId: randomUUID(),
      userId, trackId: auth.trackId, revision: auth.revision, physicsVersion: attempt.physicsVersion,
      issuedAt, expiresAt: issuedAt + 900_000, setup: { ...auth.race, seed: 1 } }
  }
  const first = sessionFor(0, attempt.issuedAt)
  const second = sessionFor(1, receivedAt)
  const rawFor = (session: RaceProofSession) => JSON.stringify({ version: 1, sessionId: session.sessionId, controls: [[60, 0, 1, 0, 0]] })
  let processingTime = receivedAt
  const processor = new CupVerifiedProofProcessor({ config, course: async job => job.session.trackId === first.trackId ? content : secondContent,
    now: () => processingTime, verify: async request => {
      const { session } = request
      return { userId, sessionId: session.sessionId, finishedAt: request.receivedAt, timeMicros,
        proofHash: raceProofHash(session, decodeRaceProof(session.sessionId, request.raw).controls),
        category: { trackId: session.trackId, revision: session.revision, physicsVersion: session.physicsVersion,
          car: session.setup.car, laps: session.setup.laps, mode: 'time-trial', difficulty: 'normal',
          build: 'stock', direction: 'forward', routeKind: 'circuit' },
        frames: [{ t: 0, x: 0, y: 0, z: 0, angle: 0, structureRunId: null },
          { t: timeMicros / 1_000_000, x: 1, y: 0, z: 0, angle: 0, structureRunId: null }] }
    } })
  return { attempt, ref, first, second, rawFor, processor, selectedRevision, afterCutoff: () => { processingTime = snapshot.endsAt + 1000 } }
}

it('atomically binds a staged tape, resumes an intermediate receipt and preserves the final score fence', async () => {
  const { attempt, ref, first, second, rawFor, processor, selectedRevision, afterCutoff } = orderedFixture()
  const initial = issueOrderedCupSession(newOrderedCupAttempt(attempt), first, first.issuedAt)
  await changeOrderedCupAttempt(config, ref, async () => initial)
  const input = { ...ref, sessionId: first.sessionId, raw: rawFor(first) }
  loseBatch = true
  await expect(submitOrderedCupProof(config, input, () => receivedAt)).rejects.toThrow('Lost batch acknowledgement')
  const jobId = cupProofJobId(userId, first.sessionId)
  expect((await readOrderedCupAttempt(config, ref))?.row.pendingJobId).toBe(jobId)
  expect(await readCupProofAdmission(config, { userId, jobId })).toMatchObject({ receivedAt })
  const job = await submitOrderedCupProof(config, input, () => receivedAt)
  expect(job.id).toBe(jobId)
  await expect(changeOrderedCupAttempt(config, ref, async current => {
    if (!current) throw new Error('Missing attempt.')
    return issueOrderedCupSession(current, second, receivedAt)
  })).rejects.toMatchObject({ status: 409 })
  const resumed = await resumeOfficialCupRound(config, ref, processor, () => receivedAt)
  expect(resumed?.receipts.map(receipt => receipt.jobId)).toEqual([jobId])
  expect((await readCupProofAdmission(config, { userId, jobId }))?.resolution).toMatchObject({ kind: 'projected' })
  expect((await readCupLifecycle(config, week))?.state.writers).toEqual([])
  await changeOrderedCupAttempt(config, ref, async current => {
    if (!current) throw new Error('Missing attempt.')
    return issueOrderedCupSession(current, second, receivedAt)
  })
  const finalJob = await submitOrderedCupProof(config, { ...ref, sessionId: second.sessionId, raw: rawFor(second) }, () => receivedAt)
  afterCutoff()
  await processor.process({ userId, jobId: finalJob.id })
  loseBatch = true
  await expect(commitOrderedCupOutcome(config, { userId, jobId: finalJob.id })).rejects.toThrow('Lost batch acknowledgement')
  const completed = await commitOrderedCupOutcome(config, { userId, jobId: finalJob.id })
  expect(completed.receipts.map(receipt => receipt.jobId)).toEqual([jobId, finalJob.id])
  expect(completed.issuedCount).toBe(2)
  expect(completed.restartsUsed).toBe(0)
  expect((await readCupLifecycle(config, week))?.state.writers).toHaveLength(1)
  expect((await readCupProofAdmission(config, { userId, jobId: finalJob.id }))?.resolution).toBeUndefined()
  await expect(recoverCupProofs(config, week, processor, snapshot.endsAt + 1000)).resolves.toBe(0)
  await expect(finalizeVerifiedCup(config, week, selectedRevision, () => snapshot.endsAt)).rejects.toMatchObject({ status: 409 })
})

it('enforces a persistent weekly session quota and forbids skipping the next ordered round', async () => {
  const { attempt, ref, first, second } = orderedFixture()
  const initial = newOrderedCupAttempt(attempt)
  expect(() => issueOrderedCupSession(initial, second, second.issuedAt)).toThrow('Invalid stored official Cup attempt')
  const issued = issueOrderedCupSession(initial, first, first.issuedAt)
  expect(issueOrderedCupSession(issued, first, first.issuedAt)).toBe(issued)
  await changeOrderedCupAttempt(config, ref, async () => ({ ...initial, issuedCount: MAX_OFFICIAL_CUP_SESSIONS }))
  await expect(changeOrderedCupAttempt(config, ref, async current => {
    if (!current) throw new Error('Missing attempt.')
    return issueOrderedCupSession(current, first, first.issuedAt)
  })).rejects.toMatchObject({ status: 429 })
  expect((await readOrderedCupAttempt(config, ref))?.row.issuedCount).toBe(MAX_OFFICIAL_CUP_SESSIONS)
})


it('keeps a long Cup playable past 48 tickets and refuses an eleventh legacy start', async () => {
  const { attempt, ref, first } = orderedFixture(true)
  const rounds = Array.from({ length: 12 }, (_, index) => {
    const round = attempt.rounds[0]
    if (!round) throw new Error('Missing Cup round.')
    return index === 0 ? round : { ...round, courseId: `official-event-${digest(String(index))}` }
  })
  const previous = randomUUID()
  const lastRun = { ...newOrderedCupAttempt({ ...attempt, rounds }), issuedCount: 48,
    completedAttemptIds: [randomUUID(), randomUUID(), randomUUID()],
    abandonedAttemptIds: [...Array.from({ length: 5 }, () => randomUUID()), previous] }
  const issued = issueOrderedCupSession(lastRun, first, first.issuedAt)
  expect(issued.issuedCount).toBe(49)
  await changeOrderedCupAttempt(config, ref, async () => ({ ...issued, abandoning: true }))
  const create = vi.fn(async () => newOrderedCupAttempt(attempt))
  const restart = (id: string) => restartCompletedCupAttempt(config, ref, id, create, () => receivedAt)
  expect((await restart(previous)).attempt.id).toBe(attempt.id)
  await expect(restart(attempt.id)).rejects.toThrow('No Cup starts remaining.')
  expect(create).not.toHaveBeenCalled()
})

it('persists the five-restart allowance and fences replaced sessions', async () => {
  const { attempt, ref, first, second, rawFor, processor } = orderedFixture()
  let row = issueOrderedCupSession(newOrderedCupAttempt(attempt), first, first.issuedAt)
  for (let index = 1; index <= 5; index++) {
    const replacement = { ...first, sessionId: `11111111-1111-4111-8111-11111111111${index}` }
    const previous = row.session?.sessionId
    row = issueOrderedCupSession(row, replacement, first.issuedAt, previous)
    expect(row.restartsUsed).toBe(index)
    expect(issueOrderedCupSession(row, first, first.issuedAt, previous)).toBe(row)
    await changeOrderedCupAttempt(config, ref, async () => row)
    expect((await readOrderedCupAttempt(config, ref))?.row.restartsUsed).toBe(index)
  }
  expect(() => issueOrderedCupSession(row, first, first.issuedAt, row.session?.sessionId)).toThrow('No Cup restarts remaining')
  expect(() => issueOrderedCupSession(row, first, first.issuedAt, '22222222-2222-4222-8222-222222222222')).toThrow('session changed')
  const current = row.session
  if (!current) throw new Error('Missing replacement session.')
  await submitOrderedCupProof(config, { ...ref, sessionId: current.sessionId, raw: rawFor(current) }, () => receivedAt)
  const verified = await resumeOfficialCupRound(config, ref, processor, () => receivedAt)
  if (!verified) throw new Error('Missing verified attempt.')
  const next = issueOrderedCupSession(verified, second, receivedAt)
  expect(next.restartsUsed).toBe(5)
  expect(next.session?.sessionId).toBe(second.sessionId)
})

it('recovers a rejected ordered round after a crash without losing the discovery fence', async () => {
  const { attempt, ref, first, rawFor } = orderedFixture()
  const initial = issueOrderedCupSession(newOrderedCupAttempt(attempt), first, first.issuedAt)
  await changeOrderedCupAttempt(config, ref, async () => initial)
  const job = await submitOrderedCupProof(config, { ...ref, sessionId: first.sessionId, raw: rawFor(first) }, () => receivedAt)
  const jobRef = { userId, jobId: job.id }
  const verify = vi.fn(async () => { throw new ReplayProofRejected('Incomplete race') })
  const processor = new CupVerifiedProofProcessor({ config, course: async () => content, verify, now: () => receivedAt })
  await processor.process(jobRef)
  expect((await readOrderedCupAttempt(config, ref))?.row.pendingJobId).toBe(job.id)
  expect((await readCupLifecycle(config, week))?.state.writers).toHaveLength(1)
  loseBatch = true
  await expect(recoverCupProofs(config, week, processor, snapshot.endsAt + 1000)).rejects.toThrow('recoveries failed')
  const after = (await readOrderedCupAttempt(config, ref))?.row
  expect(after?.pendingJobId).toBeUndefined()
  expect(after?.receipts).toEqual([])
  expect(after?.issuedCount).toBe(1)
  expect((await readCupLifecycle(config, week))?.state.writers).toHaveLength(1)
  await expect(recoverCupProofs(config, week, processor, snapshot.endsAt + 1000)).resolves.toBe(1)
  expect((await readCupLifecycle(config, week))?.state.writers).toEqual([])
  expect(verify).toHaveBeenCalledOnce()
})


async function completedVerifiedAttempt() {
  const { attempt, ref, first, second, rawFor, processor, afterCutoff } = orderedFixture(true)
  const initial = issueOrderedCupSession(newOrderedCupAttempt(attempt), first, first.issuedAt)
  await changeOrderedCupAttempt(config, ref, async () => initial)
  await submitOrderedCupProof(config, { ...ref, sessionId: first.sessionId, raw: rawFor(first) }, () => receivedAt)
  await resumeOfficialCupRound(config, ref, processor, () => receivedAt)
  await changeOrderedCupAttempt(config, ref, async current => {
    if (!current) throw new Error('Missing attempt.')
    return issueOrderedCupSession(current, second, receivedAt)
  })
  const job = await submitOrderedCupProof(config, { ...ref, sessionId: second.sessionId, raw: rawFor(second) }, () => receivedAt)
  afterCutoff()
  const final = { userId, jobId: job.id }
  await processor.process(final)
  const completed = await commitOrderedCupOutcome(config, final)
  return { final, completed, ref }
}

it('projects only ordered server receipts after cutoff and recovers lost score and resolution acknowledgements', async () => {
  const { final, completed } = await completedVerifiedAttempt()
  const board = weeklyBoardPartition(week, 'normal')
  const id = digest(JSON.stringify(['casual-cup-best', board, userId]))
  loseScore = true
  loseReceipt = true
  await expect(projectVerifiedCupScore(config, final)).rejects.toThrow('Lost receipt acknowledgement')
  const record = rows.get(address('records', board, id))
  expect(record).toMatchObject({ timeMs: 200, points: 20, revision: completed.attempt.revision, rounds: completed.receipts })
  expect(rows.get(address('players', userId, `cup-podium:${week}:normal`))).toMatchObject({ status: 'pending' })
  expect((await readCupLifecycle(config, week))?.state.writers).toHaveLength(1)
  expect((await projectVerifiedCupScore(config, final)).projectionId).toBe(record?.projectionId)
  expect((await readCupProofAdmission(config, final))?.resolution).toMatchObject({ kind: 'projected', projectionId: record?.projectionId })
  expect((await readCupLifecycle(config, week))?.state.writers).toEqual([])
  expect(await projectVerifiedCupScore(config, final)).toMatchObject({ timeMs: 200 })
  expect(awardWeeklyCupCompletion).toHaveBeenCalledOnce()
  expect([...rows.keys()].filter(key => key.startsWith('records:'))).toHaveLength(1)
})

it('replays a terminal score after exact frozen closure and ghost retention without granting rewards again', async () => {
  const { final, completed } = await completedVerifiedAttempt()
  const published = await projectVerifiedCupScore(config, final)
  await finalizeVerifiedCup(config, week, completed.attempt.revision, () => snapshot.endsAt + 1000)
  const selected = await readCupManifest(config, week)
  if (!selected) throw new Error('Missing verified manifest.')
  const closed = { ...selected, verifiedClosureComplete: true as const }
  vi.mocked(readCupManifest).mockResolvedValue(closed)
  for (const entry of completed.receipts) rows.delete(address('players', userId, entry.receipt.ghostId))
  const now = vi.spyOn(Date, 'now').mockReturnValue(snapshot.endsAt + 30 * 86_400_000)
  try {
    expect(await projectVerifiedCupScore(config, final)).toMatchObject({ projectionId: published.projectionId, timeMs: published.timeMs })
    expect(awardWeeklyCupCompletion).toHaveBeenCalledOnce()
  } finally { now.mockRestore() }
})

it('retains the final fence if any ordered ghost is missing', async () => {
  const { final, completed } = await completedVerifiedAttempt()
  const first = completed.receipts[0]
  if (!first) throw new Error('Missing first receipt.')
  rows.delete(address('players', userId, first.receipt.ghostId))
  await expect(projectVerifiedCupScore(config, final)).rejects.toThrow('ghost is missing or changed')
  expect(awardWeeklyCupCompletion).not.toHaveBeenCalled()
  expect([...rows.keys()].some(key => key.startsWith('records:'))).toBe(false)
  expect((await readCupLifecycle(config, week))?.state.writers).toHaveLength(1)
})

it('does not overwrite an unrelated existing score or release the final proof', async () => {
  const { final } = await completedVerifiedAttempt()
  const board = weeklyBoardPartition(week, 'normal')
  const id = digest(JSON.stringify(['casual-cup-best', board, userId]))
  save('records', { id, userId, leaderboardId: board, kind: 'casual-cup-best', timeMs: 1 })
  await expect(projectVerifiedCupScore(config, final)).rejects.toThrow('conflicts with existing publication')
  expect(rows.get(address('records', board, id))?.timeMs).toBe(1)
  expect(awardWeeklyCupCompletion).not.toHaveBeenCalled()
  expect((await readCupLifecycle(config, week))?.state.writers).toHaveLength(1)
})


it('recovers a completed official score after completion grant failure without re-verification', async () => {
  const { final } = await completedVerifiedAttempt()
  vi.mocked(awardWeeklyCupCompletion).mockRejectedValueOnce(new Error('Inventory temporarily unavailable'))
  await expect(projectVerifiedCupScore(config, final)).rejects.toThrow('Inventory temporarily unavailable')
  expect((await readCupProofAdmission(config, final))?.resolution).toBeUndefined()
  expect((await readCupLifecycle(config, week))?.state.writers).toHaveLength(1)
  const process = vi.fn(async (ref: typeof final) => {
    const saved = await requireAdmittedCupProof(config, ref)
    expect(saved.verification?.kind).toBe('verified')
    return saved
  })
  await expect(recoverCupProofs(config, week, { process }, snapshot.endsAt + 1000)).resolves.toBe(1)
  expect(process).toHaveBeenCalledOnce()
  expect((await readCupProofAdmission(config, final))?.resolution).toMatchObject({ kind: 'projected' })
  expect((await readCupLifecycle(config, week))?.state.writers).toEqual([])
  expect([...rows.keys()].filter(key => key.startsWith('records:'))).toHaveLength(1)
  // The existing grant is idempotent; a failed response can require another invocation.
  expect(awardWeeklyCupCompletion).toHaveBeenCalledTimes(2)
  await expect(recoverCupProofs(config, week, { process }, snapshot.endsAt + 1000)).resolves.toBe(0)
})


it('withdraws a completed but unpublished attempt without creating a ranked score or granting XP', async () => {
  const { final, completed, ref } = await completedVerifiedAttempt()
  const score = verifiedCupScoreAddress(userId, week)
  loseScore = true
  await expect(retireOfficialCupAttempt(config, ref)).resolves.toMatchObject({ retired: true })
  expect(rows.get(address('records', score.leaderboardId, score.id))).toEqual({
    ...score, kind: UNRANKED_CUP_RETIREMENT, _etag: expect.any(String),
  })
  expect((await readCupProofAdmission(config, final))?.resolution).toEqual({ kind: 'cancelled' })
  expect((await readCupLifecycle(config, week))?.state.writers).toEqual([])
  await expect(projectVerifiedCupScore(config, final)).rejects.toThrow('attempt is not complete')
  expect(awardWeeklyCupCompletion).not.toHaveBeenCalled()
  expect((await retireOfficialCupAttempt(config, ref))?.receipts).toEqual(completed.receipts)
})

it('anonymizes a published verified score while preserving its exact ranking facts', async () => {
  const { final, ref, completed } = await completedVerifiedAttempt()
  const score = verifiedCupScoreAddress(userId, week)
  await projectVerifiedCupScore(config, final)
  await retireOfficialCupAttempt(config, ref)
  expect(rows.get(address('records', score.leaderboardId, score.id))).toEqual({
    ...score, kind: 'casual-cup-withdrawn-rank', car: completed.attempt.car, timeMs: 200, _etag: expect.any(String),
  })
  expect((await readCupLifecycle(config, week))?.state.writers).toEqual([])
  await expect(projectVerifiedCupScore(config, final)).rejects.toThrow('attempt is not complete')
  expect(awardWeeklyCupCompletion).toHaveBeenCalledOnce()
})

it('recovers withdrawal when the attempt retirement committed but its acknowledgement was lost', async () => {
  const { final, ref } = await completedVerifiedAttempt()
  loseBatch = true
  await expect(retireOfficialCupAttempt(config, ref)).rejects.toThrow('Lost batch acknowledgement')
  expect((await readOrderedCupAttempt(config, ref))?.row.retired).toBe(true)
  expect((await readCupLifecycle(config, week))?.state.writers).toHaveLength(1)
  const process = vi.fn(async () => { throw new Error('Retired proof must not verify.') })
  await expect(recoverCupProofs(config, week, { process }, snapshot.endsAt + 1000)).resolves.toBe(1)
  expect(process).not.toHaveBeenCalled()
  expect((await readCupProofAdmission(config, final))?.resolution).toEqual({ kind: 'cancelled' })
  expect((await readCupLifecycle(config, week))?.state.writers).toEqual([])
})

it('invalidates an in-flight admission CAS even when retirement observed no reservation', async () => {
  const { attempt, ref, first, rawFor } = orderedFixture(true)
  const initial = issueOrderedCupSession(newOrderedCupAttempt(attempt), first, first.issuedAt)
  await changeOrderedCupAttempt(config, ref, async () => initial)
  let entered!: () => void
  let resume!: () => void
  const inside = new Promise<void>(resolve => { entered = resolve })
  const paused = new Promise<void>(resolve => { resume = resolve })
  vi.mocked(lockCupForResult).mockImplementationOnce(async () => { entered(); await paused })
  const submission = submitOrderedCupProof(config, { ...ref, sessionId: first.sessionId, raw: rawFor(first) }, () => receivedAt)
  await inside
  try {
    await retireOfficialCupAttempt(config, ref)
    expect((await readCupLifecycle(config, week))?.state.writers).toEqual([])
  } finally { resume() }
  const job = await submission
  expect(job.resolution).toEqual({ kind: 'cancelled' })
  expect((await readCupLifecycle(config, week))?.state.writers).toEqual([])
  await expect(submitOrderedCupProof(config, { ...ref, sessionId: first.sessionId, raw: rawFor(first) }, () => receivedAt))
    .rejects.toThrow('withdrawn')
})


it('never writes a ghost when a verifier finishes after its proof has been cancelled and erased', async () => {
  const { attempt, ref, first, rawFor } = orderedFixture(true)
  await changeOrderedCupAttempt(config, ref, async () => issueOrderedCupSession(newOrderedCupAttempt(attempt), first, first.issuedAt))
  const job = await submitOrderedCupProof(config, { ...ref, sessionId: first.sessionId, raw: rawFor(first) }, () => receivedAt)
  const jobRef = { userId, jobId: job.id }
  let entered!: () => void
  let release!: () => void
  const started = new Promise<void>(resolve => { entered = resolve })
  const paused = new Promise<void>(resolve => { release = resolve })
  const processor = new CupVerifiedProofProcessor({ config, course: async () => content, now: () => receivedAt,
    verify: async request => {
      entered()
      await paused
      const session = request.session
      return { userId, sessionId: session.sessionId, finishedAt: request.receivedAt, timeMicros: 100_000,
        proofHash: raceProofHash(session, decodeRaceProof(session.sessionId, request.raw).controls),
        category: { trackId: session.trackId, revision: session.revision, physicsVersion: session.physicsVersion,
          car: session.setup.car, laps: session.setup.laps, mode: 'time-trial', difficulty: 'normal',
          build: 'stock', direction: 'forward', routeKind: 'circuit' },
        frames: [{ t: 0, x: 0, y: 0, z: 0, angle: 0, structureRunId: null },
          { t: 0.1, x: 1, y: 0, z: 0, angle: 0, structureRunId: null }] }
    } })
  const work = processor.process(jobRef)
  await started
  try {
    await retireOfficialCupAttempt(config, ref)
    rows.delete(address('players', userId, job.id))
  } finally { release() }
  await expect(work).rejects.toThrow('Durable Cup proof job is missing.')
  expect([...rows.values()].some(row => row.kind === 'official-cup-round-ghost')).toBe(false)
  expect((await readCupLifecycle(config, week))?.state.writers).toEqual([])
})


it('does not recreate a podium candidate if the proof is erased during the owner transaction', async () => {
  const { final } = await completedVerifiedAttempt()
  beforeBatch = () => { rows.delete(address('players', userId, final.jobId)) }
  await expect(registerPodiumCandidate(config, userId, week, 'normal', final)).rejects.toMatchObject({ status: 409 })
  expect(rows.has(address('players', userId, `cup-podium:${week}:normal`))).toBe(false)
})

it('does not grant XP to a re-created progress document after its proof was erased', async () => {
  const { final } = await completedVerifiedAttempt()
  save('players', { ...createProgress(userId, receivedAt) })
  beforeBatch = () => {
    rows.delete(address('players', userId, final.jobId))
    save('players', { ...createProgress(userId, receivedAt + 1000) })
  }
  await expect(changeFencedProgress(config, userId, current => grantWeeklyCupXp(current, week),
    () => pendingCupProofFence(config, final, week))).rejects.toMatchObject({ status: 409 })
  expect(rows.get(address('players', userId, 'progress'))?.weeklyCupXp).toBeUndefined()
})

it('erases a previously withdrawn rank entitlement without changing the published time', async () => {
  const { final, ref, completed } = await completedVerifiedAttempt()
  await projectVerifiedCupScore(config, final)
  await retireOfficialCupAttempt(config, ref)
  expect((await eraseOfficialCupAttempt(config, ref))?.erasureComplete).toBe(true)
  const score = verifiedCupScoreAddress(userId, week)
  expect(rows.get(address('records', score.leaderboardId, score.id))).toEqual({
    ...score, kind: 'casual-cup-withdrawn-rank', car: completed.attempt.car, timeMs: 200, erased: true, _etag: expect.any(String),
  })
  expect((await eraseOfficialCupAttempt(config, ref))?.erasureComplete).toBe(true)
})


it('erasure drains an earlier rejected round whose release acknowledgement was interrupted', async () => {
  const { attempt, ref, first, rawFor } = orderedFixture(true)
  await changeOrderedCupAttempt(config, ref, async () => issueOrderedCupSession(newOrderedCupAttempt(attempt), first, first.issuedAt))
  const job = await submitOrderedCupProof(config, { ...ref, sessionId: first.sessionId, raw: rawFor(first) }, () => receivedAt)
  const processor = new CupVerifiedProofProcessor({ config, course: async () => content, now: () => receivedAt,
    verify: async () => { throw new ReplayProofRejected('Incomplete race') } })
  await processor.process({ userId, jobId: job.id })
  loseBatch = true
  await expect(commitOrderedCupOutcome(config, { userId, jobId: job.id })).rejects.toThrow('Lost batch acknowledgement')
  expect((await readOrderedCupAttempt(config, ref))?.row.pendingJobId).toBeUndefined()
  expect((await readCupLifecycle(config, week))?.state.writers).toHaveLength(1)
  expect((await eraseOfficialCupAttempt(config, ref))?.erasureComplete).toBe(true)
  expect((await readCupLifecycle(config, week))?.state.writers).toEqual([])
})


it('cannot create a first attempt from a progress ETag invalidated by account deletion', async () => {
  const { attempt, ref, first } = orderedFixture(true)
  const progress = createProgress(userId, receivedAt)
  save('players', { ...progress })
  const original = rows.get(address('players', userId, 'progress'))
  if (!original) throw new Error('Missing progress fixture.')
  const guard = { operationType: 'Patch' as const, id: 'progress', ifMatch: original._etag,
    resourceBody: { condition: `FROM c WHERE c._etag = ${JSON.stringify(original._etag)}`,
      operations: [{ op: 'set' as const, path: '/revision', value: progress.revision }] } }
  beforeBatch = () => {
    save('players', { ...progress, accountDeletionRequestedAt: receivedAt })
  }
  await expect(changeOrderedCupAttempt(config, ref, async () =>
    issueOrderedCupSession(newOrderedCupAttempt(attempt), first, first.issuedAt), guard)).rejects.toMatchObject({ status: 409 })
  expect(await readOrderedCupAttempt(config, ref)).toBeUndefined()
})


async function completeRestartedGeneration(previous: Awaited<ReturnType<typeof completedVerifiedAttempt>>, micros: number) {
  const { attempt, ref, first, second, rawFor, processor } = orderedFixture(true, micros)
  const next = await restartCompletedCupAttempt(config, ref, previous.completed.attempt.id,
    async () => newOrderedCupAttempt(attempt), () => receivedAt)
  expect(next.issuedCount).toBe(previous.completed.issuedCount)
  await changeOrderedCupAttempt(config, ref, async () => issueOrderedCupSession(next, first, first.issuedAt))
  await submitOrderedCupProof(config, { ...ref, sessionId: first.sessionId, raw: rawFor(first) }, () => receivedAt)
  await resumeOfficialCupRound(config, ref, processor, () => receivedAt)
  await changeOrderedCupAttempt(config, ref, async current => {
    if (!current) throw new Error('Missing attempt.')
    return issueOrderedCupSession(current, second, receivedAt)
  })
  const job = await submitOrderedCupProof(config, { ...ref, sessionId: second.sessionId, raw: rawFor(second) }, () => receivedAt)
  const final = { userId, jobId: job.id }
  await processor.process(final)
  const completed = await commitOrderedCupOutcome(config, final)
  return { final, completed, ref }
}

it('keeps the best of slower, equal and faster verified attempts and preserves the weekly quota', async () => {
  const initial = await completedVerifiedAttempt()
  await projectVerifiedCupScore(config, initial.final)
  const addressOfBest = verifiedCupScoreAddress(userId, week)
  const key = address('records', addressOfBest.leaderboardId, addressOfBest.id)
  const firstBest = rows.get(key)
  const slower = await completeRestartedGeneration(initial, 200_000)
  await projectVerifiedCupScore(config, slower.final)
  expect(rows.get(key)?.projectionId).toBe(firstBest?.projectionId)
  const equal = await completeRestartedGeneration(slower, 100_000)
  await projectVerifiedCupScore(config, equal.final)
  expect(rows.get(key)?.projectionId).toBe(firstBest?.projectionId)
  const faster = await completeRestartedGeneration(equal, 50_000)
  if (!firstBest) throw new Error('Missing leaderboard fixture.')
  save('records', { ...firstBest, name: 'Hidden racer', moderated: true })
  loseScore = true
  const improved = await projectVerifiedCupScore(config, faster.final)
  expect(rows.get(key)).toMatchObject({ projectionId: improved.projectionId, timeMs: 100, moderated: true, name: 'Hidden racer' })
  expect(faster.completed.issuedCount).toBe(8)
  expect(faster.completed.completedAttemptIds).toHaveLength(3)
  expect(await projectVerifiedCupScore(config, initial.final)).toMatchObject({ timeMs: 200 })
  expect(rows.get(key)?.projectionId).toBe(improved.projectionId)
  expect((await readCupLifecycle(config, week))?.state.writers).toEqual([])
  expect((await eraseOfficialCupAttempt(config, faster.ref))?.erasureComplete).toBe(true)
  expect(rows.get(key)).toMatchObject({ kind: 'casual-cup-withdrawn-rank', timeMs: 100, erased: true })
})

it('rejects restart before final projection and recovers the same restart after a lost batch response', async () => {
  const initial = await completedVerifiedAttempt()
  const { attempt } = orderedFixture(true)
  const create = vi.fn(async () => newOrderedCupAttempt(attempt))
  const restart = () => restartCompletedCupAttempt(config, initial.ref, initial.completed.attempt.id, create, () => receivedAt)
  await expect(restart()).rejects.toThrow('Finish publishing')
  expect(create).not.toHaveBeenCalled()
  await projectVerifiedCupScore(config, initial.final)
  loseBatch = true
  await expect(restart()).rejects.toThrow('Lost batch acknowledgement')
  const next = await restart()
  expect(next.attempt.id).toBe(attempt.id)
  expect(next.issuedCount).toBe(2)
  expect(next.restartsUsed).toBe(0)
  expect(create).toHaveBeenCalledOnce()
  expect(await readArchivedCupAttempt(config, initial.ref, initial.completed.attempt.id)).toEqual(initial.completed)
})


it('abandons a pending round without withdrawing an existing best or resetting the quota', async () => {
  const previous = await completedVerifiedAttempt()
  await projectVerifiedCupScore(config, previous.final)
  const { attempt, ref, first, rawFor } = orderedFixture(true)
  const next = await restartCompletedCupAttempt(config, ref, previous.completed.attempt.id,
    async () => newOrderedCupAttempt(attempt), () => receivedAt)
  await changeOrderedCupAttempt(config, ref, async () => issueOrderedCupSession(next, first, first.issuedAt))
  const pending = await submitOrderedCupProof(config, { ...ref, sessionId: first.sessionId, raw: rawFor(first) }, () => receivedAt)
  const score = verifiedCupScoreAddress(userId, week)
  const best = rows.get(address('records', score.leaderboardId, score.id))
  loseBatch = true
  await expect(abandonOfficialCupAttempt(config, ref, attempt.id)).rejects.toThrow('Lost batch acknowledgement')
  expect((await readOrderedCupAttempt(config, ref))?.row.abandoning).toBe(true)
  const processor = { process: vi.fn(async () => { throw new Error('Abandoned proof must not verify.') }) }
  await expect(recoverCupProofs(config, week, processor, snapshot.endsAt + 1000)).resolves.toBe(1)
  expect(processor.process).not.toHaveBeenCalled()
  expect((await readCupProofAdmission(config, { userId, jobId: pending.id }))?.resolution).toEqual({ kind: 'cancelled' })
  expect((await readCupLifecycle(config, week))?.state.writers).toEqual([])
  const fresh = orderedFixture(true).attempt
  const restarted = await restartCompletedCupAttempt(config, ref, attempt.id,
    async () => newOrderedCupAttempt(fresh), () => receivedAt)
  expect(restarted.issuedCount).toBe(3)
  expect(restarted.restartsUsed).toBe(0)
  expect(restarted.completedAttemptIds).toEqual([previous.completed.attempt.id])
  expect(restarted.abandonedAttemptIds).toEqual([attempt.id])
  expect(rows.get(address('records', score.leaderboardId, score.id))).toEqual(best)
  await expect(submitOrderedCupProof(config, { ...ref, sessionId: first.sessionId, raw: rawFor(first) }, () => receivedAt))
    .resolves.toMatchObject({ resolution: { kind: 'cancelled' } })
  expect((await eraseOfficialCupAttempt(config, ref))?.erasureComplete).toBe(true)
})

it('cancels a staged tape on explicit abandonment before the paused admission CAS can recreate a writer', async () => {
  const { attempt, ref, first, rawFor } = orderedFixture(true)
  await changeOrderedCupAttempt(config, ref, async () => issueOrderedCupSession(newOrderedCupAttempt(attempt), first, first.issuedAt))
  let entered!: () => void
  let resume!: () => void
  const inside = new Promise<void>(resolve => { entered = resolve })
  const paused = new Promise<void>(resolve => { resume = resolve })
  vi.mocked(lockCupForResult).mockImplementationOnce(async () => { entered(); await paused })
  const submission = submitOrderedCupProof(config, { ...ref, sessionId: first.sessionId, raw: rawFor(first) }, () => receivedAt)
  await inside
  try {
    expect((await abandonOfficialCupAttempt(config, ref, attempt.id)).abandoning).toBe(true)
  } finally { resume() }
  expect((await submission).resolution).toEqual({ kind: 'cancelled' })
  expect((await readCupLifecycle(config, week))?.state.writers).toEqual([])
  expect([...rows.values()].some(row => row.kind === 'casual-cup-best' || row.kind === 'official-cup-retired')).toBe(false)
})


it('resolves a never-admitted staged tape after durable closure without counting it as a verified race', async () => {
  const { attempt, ref, first, rawFor, selectedRevision } = orderedFixture(true)
  await changeOrderedCupAttempt(config, ref, async () => issueOrderedCupSession(newOrderedCupAttempt(attempt), first, first.issuedAt))
  loseBatch = true
  await expect(submitOrderedCupProof(config, { ...ref, sessionId: first.sessionId, raw: rawFor(first) }, () => receivedAt))
    .rejects.toThrow('Lost batch acknowledgement')
  await finalizeVerifiedCup(config, week, selectedRevision, () => snapshot.endsAt)
  const process = vi.fn(async () => { throw new Error('Unadmitted proof must not verify.') })
  const result = await resumeOfficialCupRound(config, ref, { process }, () => snapshot.endsAt + 1000)
  expect(result?.pendingJobId).toBeUndefined()
  expect(result?.receipts).toEqual([])
  expect(process).not.toHaveBeenCalled()
  expect((await readCupProofAdmission(config, { userId, jobId: cupProofJobId(userId, first.sessionId) }))?.resolution).toEqual({ kind: 'cancelled' })
  expect((await readCupLifecycle(config, week))?.state.writers).toEqual([])
})


it('returns one pinned verified leader round without exposing owner proof identifiers and respects moderation', async () => {
  const { final } = await completedVerifiedAttempt()
  const published = await projectVerifiedCupScore(config, final)
  const score = verifiedCupScoreAddress(userId, week)
  const stored = rows.get(address('records', score.leaderboardId, score.id))
  if (!stored) throw new Error('Missing verified leader fixture.')
  const { moderated: _moderated, ...publicRecord } = stored
  save('records', { ...publicRecord, name: 'Public racer' })
  const selected = await readCupManifest(config, week, 'current')
  if (!selected) throw new Error('Missing verified Cup manifest.')
  const configuration = { source: 'published' as const, schemaVersion: 1 as const, snapshot: selected.snapshot, revision: selected.revision }
  const input = { viewer: '222', configuration, roundIndex: 0, expectedProjectionId: published.projectionId }
  const leader = await readVerifiedLeaderGhost(config, input)
  expect(leader).toMatchObject({ name: 'Public racer', projectionId: published.projectionId, roundIndex: 0, timeMs: 200 })
  expect(leader).not.toHaveProperty('userId')
  expect(leader).not.toHaveProperty('jobId')
  expect(JSON.parse(leader?.content ?? '{}')).toMatchObject({ time: 0.1 })
  await expect(readVerifiedLeaderGhost(config, { ...input, viewer: userId, rival: { mode: 'personal' } })).resolves.toEqual(leader)
  await expect(readVerifiedLeaderGhost(config, { ...input, rival: { mode: 'nearest' } })).resolves.toBeNull()
  await expect(readVerifiedLeaderGhost(config, { ...input, expectedProjectionId: digest('other projection') })).rejects.toMatchObject({ status: 409 })
  save('records', { ...publicRecord, moderated: true })
  await expect(readVerifiedLeaderGhost(config, input)).resolves.toBeNull()
})

it('rejects a reward when deletion was already recorded on progress', async () => {
  const { final } = await completedVerifiedAttempt()
  save('players', { ...createProgress(userId, receivedAt), accountDeletionRequestedAt: receivedAt })
  const fence = vi.fn(() => pendingCupProofFence(config, final, week))
  await expect(changeFencedProgress(config, userId, current => grantWeeklyCupXp(current, week), fence)).rejects.toMatchObject({ status: 410 })
  expect(fence).not.toHaveBeenCalled()
  expect(rows.get(address('players', userId, 'progress'))).toMatchObject({ accountDeletionRequestedAt: receivedAt })
  expect(rows.get(address('players', userId, 'progress'))?.weeklyCupXp).toBeUndefined()
})

it('cannot grant if deletion wins between the progress read and the authority read', async () => {
  const { final } = await completedVerifiedAttempt()
  const current = createProgress(userId, receivedAt)
  save('players', current)
  const fence = async () => {
    const guard = await pendingCupProofFence(config, final, week)
    save('players', { ...current, accountDeletionRequestedAt: receivedAt })
    return guard
  }
  await expect(changeFencedProgress(config, userId, progress => grantWeeklyCupXp(progress, week), fence)).rejects.toMatchObject({ status: 410 })
  expect(rows.get(address('players', userId, 'progress'))).toMatchObject({ accountDeletionRequestedAt: receivedAt })
  expect(rows.get(address('players', userId, 'progress'))?.weeklyCupXp).toBeUndefined()
})
