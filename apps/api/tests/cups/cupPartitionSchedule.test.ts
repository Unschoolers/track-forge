import { studioSkinId } from '../../../../src/domain/progression/vehicleSkinId.js'
import { checkPublishedPrize } from '../../src/cups/publishedSkin.js'
import { hasReleasedRacer, releaseRacer, requirePublishedRacer, saveCupLegendaryArtwork } from '../../src/admin/racerStore.js'
import * as progressRepository from '../../src/progression/repository.js'
import { createProgress, type PlayerProgress } from '../../src/progression/progress.js'
import { FORGE_PASS, forgeLevel } from '../../../../src/domain/progression/forgePass.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { FRIEND_PARTITION } from '../../src/social/friendRepository.js'
import { naturalPartitionedWindow } from '../../src/cups/cupPartitionCalendar.js'
import { SEASON_CHAMPIONSHIP } from '../../../../src/domain/race/seasonChampionship.js'
import { seasonChampionshipHandler } from '../../src/cups/seasonChampionshipRoutes.js'
import { readSeasonChampionship } from '../../src/cups/seasonChampionship.js'
import { cupLeaderboardHandler } from '../../src/cups/cupLeaderboardRoutes.js'
import { cupLeaderboardAvatars } from '../../src/cups/cupLeaderboardAvatars.js'
import { readVerifiedLeaderGhost } from '../../src/cups/cupVerifiedLeaderGhost.js'
import { validCupRoundReceipt } from '../../src/cups/cupProofVerification.js'
import { assertCupScoringManifest, sameCupRoundReceipt } from '../../src/cups/cupVerifiedScore.js'
import { verifiedRound } from '../../src/cups/cupVerifiedRoundStore.js'
import { cupRevision } from '../../src/cups/cupContentSafety.js'
import { readReportedCupContent, hideReportedCupContent, readReportedCupReviewMetadata } from '../../src/cups/cupReportedContent.js'
import { erasePartitionedCupStep } from '../../src/cups/cupPartitionErasure.js'
import { claimPartitionedPlacement } from '../../src/cups/cupPartitionRewards.js'
import { editCupRacerReward, replaceCupLegendaryArtwork } from '../../src/cups/cupRacerRewardEdit.js'
import { prunePartitionedCupArtifactStep } from '../../src/cups/cupPartitionArtifactRetention.js'
import { CUP_REPLAY_RETENTION_MS } from '../../src/cups/cupReplayRetentionPolicy.js'
import { markCupOwnerErasure } from '../../src/cups/cupOwnerInventory.js'
import { readOfficialAttemptView, publicProofStatus } from '../../src/cups/cupOfficialAttemptView.js'
import { cupOfficialAttemptHandler } from '../../src/cups/cupOfficialAttemptRoutes.js'
import { resumePartitionedCupRound, submitPartitionedCupRound } from '../../src/cups/cupPartitionAttemptService.js'
import { randomUUID } from 'node:crypto'
import { registeredPlayerName } from '../../src/auth/playerNames.js'
import { admitPartitionedCupProof, issuePartitionedCupRound, restartPartitionedCup } from '../../src/cups/cupPartitionAdmission.js'
import { abandonPartitionedCup, commitPartitionedCupOutcome, withdrawPartitionedCup } from '../../src/cups/cupPartitionOutcome.js'
import { frozenCupCounts, settlePodium } from '../../src/cups/cupPodium.js'
import { activeCupWeek, withEffectiveCupWindow } from '../../src/cups/cupEffectiveSchedule.js'
import { finalizePartitionedCup, recoverPartitionedCup } from '../../src/cups/cupPartitionClosure.js'
import { participantWrite, participantId } from '../../src/cups/cupPartitionParticipant.js'
import { createCupAttempt, cupRoundAuthorization } from '../../src/cups/cupAttempt.js'
import { newOrderedCupAttempt, issueOrderedCupSession } from '../../src/cups/cupOrderedAttempt.js'
import { cupSnapshotRevision } from '../../src/cups/historicalCupManifest.js'
import { digest } from '../../src/tracks/trackBackup.js'
import { creatorSafetyKey } from '../../src/moderation/publicContentSafety.js'
import { processPartitionedCupProof } from '../../src/cups/cupPartitionProof.js'
import { ReplayProofRejected } from '../../src/verification/replayErrors.js'
import { decodeRaceProof, physicsVersion, raceProofHash, replayBuildIdentity, type RaceProofSession } from '../../src/verification/replayVerification.js'
import type { ReplayWorkerRequest, VerifiedProof } from '../../src/verification/replayWorker.js'
import { verifiedCupScoreAddress } from '../../src/cups/cupVerifiedScoreRetirement.js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { requireFixture } from '../../../../tests/fixtures/requireFixture.js'
import { decodeCupLeaderboard, SOLO_WEEKLY_BOARD, weeklyCup } from '../../../../src/domain/race/cupLeaderboard.js'
import { LINEUP_CUP_SCORING, MIXED_CUP_SCORING, mixedCupScore } from '../../../../src/domain/race/mixedCup.js'
import { racerCardRarity } from '../../../../src/domain/progression/racerCards.js'
import { VERIFIED_CUP_SCORING, TUNED_CUP_SCORING, TUNED_CUP_TUNING_REVISION, cupExtraReward, type CupSnapshot } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { newCupLifecycle, reserveCupWriter } from '../../../../src/domain/race/cupLifecycle.js'
import { FIRST_PARTITIONED_CUP_WEEK, cupPartitionId } from '../../src/cups/cupStorageLocation.js'
import { createCupRepository } from '../../src/cups/cupPartitionRepository.js'
import { commitPartitionedCupMutation, editScheduledCupReward, initializePartitionedCupSchedule, readPartitionedCupGate } from '../../src/cups/cupPartitionSchedule.js'
import { CUP_SCHEDULE_LOCK_ID } from '../../src/cups/cupScheduleLock.js'
import type { CupReward } from '../../../../src/domain/race/weeklyEvents.js'
import { readCupManifest, renamePublishedCup } from '../../src/cups/weeklyCupManifestStore.js'
import { readRemoteCupCourse } from '../../src/cups/weeklyCupCourseStore.js'
import type { PlayerTuning } from '../../src/verification/replayContract.js'
import { changeCupLifecycle, readCupLifecycle, readLegacyCupLifecycle } from '../../src/cups/cupLifecycleStore.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'

const safety = vi.hoisted(() => ({ report: vi.fn(), setBlock: vi.fn(), blocked: vi.fn(async (_viewer: string): Promise<{ key: string; name?: string }[]> => []), suspendedAmong: vi.fn(async () => new Set<string>()) }))
vi.mock('../../src/cups/publishedSkin.js', () => ({ checkPublishedPrize: vi.fn() }))
vi.mock('../../src/admin/racerStore.js', () => ({ requirePublishedRacer: vi.fn(async () => ({})), releaseRacer: vi.fn(async () => {}),
  hasReleasedRacer: vi.fn(async () => false), saveCupLegendaryArtwork: vi.fn() }))
vi.mock('@azure/functions', () => ({ app: { http: vi.fn(), timer: vi.fn() } }))
vi.mock('../../src/auth/auth.js', () => (() => { const gameUser = vi.fn(async () => '222'); return { gameUser, registeredGameUser: gameUser } })())
vi.mock('../../src/infrastructure/config.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/infrastructure/config.js')>(),
  getConfig: () => config,
}))
vi.mock('../../src/cups/cupEffectiveSchedule.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/cups/cupEffectiveSchedule.js')>(),
  activeCupWeek: vi.fn(async () => week),
}))
vi.mock('../../src/cups/cupPodium.js', { spy: true })
vi.mock('../../src/cups/cupLeaderboardAvatars.js', () => ({ cupLeaderboardAvatars: vi.fn(async () => new Map()) }))
vi.mock('../../src/cups/cupOwnerInventory.js', () => ({ registerCupOwner: vi.fn(async () => {}), markCupOwnerErasure: vi.fn(async () => {}), reopenDriftCompletion: vi.fn(async () => {}) }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/account/accountDeletionStore.js', () => ({ requireAccountNotDeleting: vi.fn(async () => {}) }))
vi.mock('../../src/moderation/publicContentSafety.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/moderation/publicContentSafety.js')>(),
  cosmosPublicContentSafety: () => ({ suspended: async () => false, ...safety }),
}))
vi.mock('../../src/progression/repository.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/progression/repository.js')>(),
  readProgress: vi.fn(async () => ({ _etag: 'progress' })),
}))
vi.mock('../../src/auth/playerNames.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/auth/playerNames.js')>(),
  registeredPlayerName: vi.fn(async () => 'Test racer'),
}))
vi.mock('../../src/verification/replayVerification.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/verification/replayVerification.js')>(),
  physicsVersion: vi.fn(async (pinned?: string) => pinned ?? 'a'.repeat(64)),
  createRaceProofSession: async (userId: string, trackId: string, revision: string, { cupPhysicsVersion, ...race }: Pick<RaceProofSession['setup'], 'car' | 'laps' | 'cup' | 'playerTuning'> & { cupPhysicsVersion?: string }, now: number): Promise<RaceProofSession> => ({
    sessionId: randomUUID(), userId, trackId, revision, physicsVersion: cupPhysicsVersion ?? await physicsVersion(), issuedAt: now, expiresAt: now + 900_000,
    setup: { ...race, seed: 1 },
  }),
}))
vi.mock('../../src/cups/weeklyCupCourseStore.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/cups/weeklyCupCourseStore.js')>(),
  readRemoteCupCourse: vi.fn(async () => course),
}))
vi.mock('../../src/tracks/publicationValidation.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/tracks/publicationValidation.js')>(),
  frozenDriftMasteryCourse: vi.fn(async (_content: string, id: string) => `v3:${digest(id).slice(0, 16)}`),
}))
const config = {} as ApiConfig
const week = FIRST_PARTITIONED_CUP_WEEK
const cupId = cupPartitionId(week)
const snapshot: CupSnapshot = { ...weeklyCup(week), scoring: VERIFIED_CUP_SCORING }
const effectiveWindow = { startsAt: Date.parse('2026-12-21T00:00:00Z'), endsAt: Date.parse('2026-12-28T00:00:00Z') }
const now = Date.parse('2026-12-17T16:00:00Z')
const trackId = `official-event-${digest('partition-course')}`
const courseContent = JSON.stringify({ id: trackId, origin: 'seeded', lighting: 'day', routeKind: 'circuit' })
const course = { trackId, content: courseContent, contentDigest: digest(courseContent) }
const competitive: CupSnapshot = { ...snapshot, trackIds: [trackId], roundSettings: [{ laps: 1, lighting: 'day', weather: 'clear' }] }
const query = vi.fn()
const read = vi.fn()
const item = vi.fn()
const batch = vi.fn()
type Row = { id: string; cupId: string; _etag: string; [key: string]: unknown }
type Operation = { operationType: 'Create' | 'Replace' | 'Delete' | 'Patch'; id?: string; ifMatch?: string; resourceBody?: Row; }
const rows = new Map<string, Row>()
let version = 0
let reverseTies = false
let extraEmptyRivalPages = 0

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  rows.clear()
  version = 0
  reverseTies = false
  extraEmptyRivalPages = 0
  item.mockImplementation((id: string, partition: string) => ({
    read: (options: unknown) => read(id, partition, options),
  }))
  read.mockImplementation(async (id: string, partition: string) => {
    const row = rows.get(id)
    const expectedPartition = row?.kind === 'friend-list' ? FRIEND_PARTITION : cupId
    const resource = partition === expectedPartition ? row : undefined
    return resource ? { resource: structuredClone(resource), statusCode: 200, headers: { 'x-ms-session-token': String(version) } } : { statusCode: 404 }
  })
  batch.mockImplementation(async (operations: Operation[], partition: string) => {
    expect(partition).toBe(cupId)
    const conflict = operations.find(op => op.operationType === 'Create'
      ? rows.has(requireFixture(op.resourceBody).id) : rows.get(requireFixture(op.id))?._etag !== op.ifMatch)
    if (conflict) return { result: operations.map(op => ({ statusCode: op === conflict ? (op.operationType === 'Create' ? 409 : 412) : 424 })) }
    for (const op of operations) {
      if (op.operationType === 'Delete') rows.delete(requireFixture(op.id))
      else if (op.operationType === 'Patch') {
        const document = { ...requireFixture(rows.get(requireFixture(op.id))) }
        const body = op.resourceBody as unknown as { operations: { op: string; path: string; value?: unknown }[] }
        for (const patch of body.operations) {
          if (patch.op === 'remove') delete document[patch.path.slice(1)]
          else document[patch.path.slice(1)] = patch.value
        }
        rows.set(document.id, { ...document, _etag: String(++version) })
      } else {
        const document = requireFixture(op.resourceBody)
        rows.set(document.id, { ...document, _etag: String(++version) })
      }
    }
    return { result: operations.map(op => ({ statusCode: op.operationType === 'Create' ? 201 : 200 })) }
  })
  const fetchAll = async (spec: { query: string; parameters: { name: string; value: unknown }[] }, options: { maxItemCount?: number | undefined; partitionKey: string; sessionToken: string }) => {
    expect(options.partitionKey).toBe(cupId)
    expect(options.sessionToken).toEqual(expect.any(String))
    const param = (name: string) => spec.parameters.find(parameter => parameter.name === name)?.value
    if (spec.query.includes('VALUE c.row.attempt.physicsVersion')) {
      const entrant = [...rows.values()].find(row => row.kind === param('@kind'))
      return { resources: entrant ? [(entrant.row as { attempt: { physicsVersion: string } }).attempt.physicsVersion] : [] }
    }
    if (param('@ghost') !== undefined) return { resources: [...rows.values()].filter(row =>
      row.kind === param('@ghost') || (row.kind === param('@proof') && row.resolution !== undefined && row.tapePruned === undefined))
      .slice(0, options.maxItemCount) }
    if (spec.query.includes('c.userId = @user')) return { resources: [...rows.values()].filter(row => row.userId === param('@user')).slice(0, options.maxItemCount) }
    const selected = [...rows.values()].filter(row => (row.kind === (param('@kind') ?? param('@live')) || ((param('@withdrawn') || param('@withdrawnKind')) && row.kind === 'casual-cup-withdrawn-rank')) &&
      (param('@id') === undefined || row.id === param('@id')) &&
      (param('@car') === undefined || row.car === param('@car')) &&
      (param('@time') === undefined || (spec.query.includes('c.timeMs <=') ? Number(row.timeMs) <= Number(param('@time')) : (spec.query.includes('c.timeMs <') ? Number(row.timeMs) < Number(param('@time')) : Number(row.timeMs) > Number(param('@time'))))))
      .sort((a, b) => spec.query.includes('DESC') ? Number(b.timeMs) - Number(a.timeMs) : Number(a.timeMs) - Number(b.timeMs))
    if (spec.query.includes('COUNT(1)')) return { resources: [selected.length] }
    if (spec.query.includes('VALUE c.timeMs')) return { resources: selected.map(row => Number(row.timeMs)) }
    return { resources: selected.slice(0, options.maxItemCount ?? selected.length).map(row => structuredClone(row)) }
  }
  query.mockImplementation((spec: Parameters<typeof fetchAll>[0], options: Parameters<typeof fetchAll>[1]) => {
    let offset = 0
    let more = true
    let empty = extraEmptyRivalPages
    return {
      fetchAll: () => fetchAll(spec, options),
      hasMoreResults: () => more,
      async fetchNext() {
        if (empty > 0) {
          empty--
          return { resources: [] }
        }
        const result = await fetchAll(spec, { ...options, maxItemCount: undefined })
        const candidates = result.resources as readonly Row[]
        const ranked = reverseTies ? [...candidates].reverse().sort((a, b) => Number(b.timeMs) - Number(a.timeMs)) : candidates
        const end = offset + Math.min(options.maxItemCount ?? ranked.length, 8)
        const resources = ranked.slice(offset, end)
        offset = end
        more = offset < ranked.length
        return { resources }
      },
    }
  })
  vi.mocked(cosmosContainer).mockReturnValue({ item, items: { batch, query } } as unknown as ReturnType<typeof cosmosContainer>)
})

afterEach(() => { vi.unstubAllEnvs() })

it('initializes a verified selection, immutable revision and effective gate atomically in cups', async () => {
  const manifest = await initializePartitionedCupSchedule(config, snapshot, effectiveWindow, now)
  expect(batch).toHaveBeenCalledTimes(1)
  expect(rows.get('manifest')).toMatchObject(JSON.parse(JSON.stringify({ ...manifest, cupId })))
  expect(rows.get(`revision:${manifest.revision}`)).toMatchObject({ revision: manifest.revision, cupId })
  expect(rows.get('lifecycle-v1')).toMatchObject({ revision: manifest.revision, effectiveWindow, state: newCupLifecycle(week), cupId })
  await expect(readCupManifest(config, week)).resolves.toMatchObject(manifest)
  expect(read).toHaveBeenLastCalledWith('lifecycle-v1', cupId, { sessionToken: String(version) })
  expect(await readCupLifecycle(config, week)).toMatchObject({ state: newCupLifecycle(week) })
  expect(vi.mocked(cosmosContainer).mock.calls.every(([, name]) => name === 'cups')).toBe(true)
  await expect(initializePartitionedCupSchedule(config, { ...snapshot, title: 'Different Cup' }, effectiveWindow, now)).rejects.toMatchObject({ status: 409 })
  expect(rows.size).toBe(3)
  expect(rows.get('manifest')).toMatchObject(JSON.parse(JSON.stringify(manifest)))
})

it('never initializes a started effective week or a nonverified selection', async () => {
  await expect(initializePartitionedCupSchedule(config, snapshot, effectiveWindow, effectiveWindow.startsAt - 300_000)).rejects.toMatchObject({ status: 409 })
  await expect(initializePartitionedCupSchedule(config, weeklyCup(week), effectiveWindow, now)).rejects.toMatchObject({ status: 409 })
  expect(batch).not.toHaveBeenCalled()
})

it('rejects a stale gate CAS atomically without leaving participant data behind', async () => {
  await initializePartitionedCupSchedule(config, snapshot, effectiveWindow, now)
  const repository = createCupRepository(config, week)
  const observed = requireFixture(await readPartitionedCupGate(repository, week))
  const state = requireFixture(reserveCupWriter(observed.document.state, { token: 'a'.repeat(32), week, purpose: 'score' }))
  const participant = { id: 'participant:one', kind: 'participant' }
  await expect(commitPartitionedCupMutation(repository, observed, state, [{ kind: 'create', document: participant }])).resolves.toBe(true)
  const staleParticipant = { id: 'participant:two', kind: 'participant' }
  await expect(commitPartitionedCupMutation(repository, observed, state, [{ kind: 'create', document: staleParticipant }])).resolves.toBe(false)
  expect(rows.has(participant.id)).toBe(true)
  expect(rows.has(staleParticipant.id)).toBe(false)
  expect(() => commitPartitionedCupMutation(repository, observed, state, [{ kind: 'delete', id: 'manifest', etag: 'x' }])).toThrow('cannot modify')
})

it('fails closed on a missing or mismatched selection gate and never falls back to inbox', async () => {
  await expect(readCupManifest(config, week)).resolves.toBeUndefined()
  await initializePartitionedCupSchedule(config, snapshot, effectiveWindow, now)
  rows.delete('lifecycle-v1')
  await expect(readCupManifest(config, week)).rejects.toThrow('selection and gate disagree')
  expect(vi.mocked(cosmosContainer).mock.calls.every(([, name]) => name === 'cups')).toBe(true)
})

it('leaves legacy writes fenced, preserves explicit legacy migration reads and does not weaken Strong requests', async () => {
  await expect(changeCupLifecycle(config, week, state => state)).rejects.toMatchObject({ status: 409 })
  await expect(readCupLifecycle(config, week, 'current')).rejects.toMatchObject({ status: 409 })
  await expect(readCupManifest(config, week, 'current')).rejects.toMatchObject({ status: 409 })
  expect(cosmosContainer).not.toHaveBeenCalled()
  await expect(readLegacyCupLifecycle(config, week)).resolves.toBeUndefined()
  expect(cosmosContainer).toHaveBeenCalledWith(config, 'inbox')
  expect(batch).not.toHaveBeenCalled()
})

async function seedParticipant(userId: string) {
  const ref = { userId, week }
  const receivedAt = effectiveWindow.endsAt - 1000
  const configuration = { schemaVersion: 1 as const, source: 'published' as const, snapshot: competitive,
    revision: cupSnapshotRevision(competitive), effectiveWindow, calendarAdjusted: true as const }
  const attempt = createCupAttempt({ userId, configuration, courses: [course], physicsVersion: 'a'.repeat(64), now: receivedAt - 5000 })
  const auth = cupRoundAuthorization(attempt, { userId, activeWeek: week, activeRevision: configuration.revision,
    physicsVersion: attempt.physicsVersion, now: attempt.issuedAt, roundIndex: 0 })
  const session: RaceProofSession = { userId, sessionId: randomUUID(), trackId: auth.trackId, revision: auth.revision,
    physicsVersion: attempt.physicsVersion, issuedAt: attempt.issuedAt, expiresAt: attempt.issuedAt + 900_000,
    setup: { ...auth.race, seed: 1 } }
  const row = issueOrderedCupSession(newOrderedCupAttempt(attempt), session, attempt.issuedAt)
  const repository = createCupRepository(config, week)
  const gate = requireFixture(await readPartitionedCupGate(repository, week))
  expect(await commitPartitionedCupMutation(repository, gate, gate.document.state, [participantWrite(row)])).toBe(true)
  return { ...ref, sessionId: session.sessionId, raw: JSON.stringify({ version: 1, sessionId: session.sessionId, controls: [[60, 0, 1, 0, 0]] }), receivedAt }
}

it('isolates two participants, replays an accepted tape after cutoff and freezes only after terminal reconciliation', async () => {
  await initializePartitionedCupSchedule(config, competitive, effectiveWindow, now)
  const first = await seedParticipant('111')
  const second = await seedParticipant('222')
  expect(participantId(first)).not.toBe(participantId(second))
  const one = await admitPartitionedCupProof(config, first, () => first.receivedAt)
  const two = await admitPartitionedCupProof(config, second, () => second.receivedAt)
  await expect(admitPartitionedCupProof(config, first, () => effectiveWindow.endsAt)).resolves.toMatchObject({ id: one.id, receivedAt: first.receivedAt })
  const altered = { ...first, raw: first.raw.replace('[[60,', '[[61,') }
  await expect(admitPartitionedCupProof(config, altered, () => first.receivedAt)).rejects.toMatchObject({ status: 409 })
  await expect(finalizePartitionedCup(config, week, () => effectiveWindow.endsAt)).rejects.toMatchObject({ status: 409 })
  expect(query).not.toHaveBeenCalled()
  const reject = vi.fn(async () => { throw new ReplayProofRejected('Incomplete race') })
  const firstRef = { ...first, jobId: one.id }
  const secondRef = { ...second, jobId: two.id }
  await expect(processPartitionedCupProof(config, firstRef, () => effectiveWindow.endsAt, reject)).resolves.toMatchObject({ resolution: { kind: 'rejected' } })
  await commitPartitionedCupOutcome(config, firstRef)
  await withdrawPartitionedCup(config, secondRef)
  await expect(processPartitionedCupProof(config, secondRef, () => effectiveWindow.endsAt, reject)).resolves.toMatchObject({ resolution: { kind: 'cancelled' } })
  expect(reject).toHaveBeenCalledOnce()
  await expect(finalizePartitionedCup(config, week, () => effectiveWindow.endsAt)).resolves.toEqual([])
  expect(query).toHaveBeenCalledOnce()
  expect(query.mock.calls[0]?.[1]).toMatchObject({ partitionKey: cupId, sessionToken: expect.any(String) })
  await expect(finalizePartitionedCup(config, week, () => effectiveWindow.endsAt + 1)).resolves.toEqual([])
  expect(query).toHaveBeenCalledOnce()
})

function verifiedResult(request: ReplayWorkerRequest, micros: number): VerifiedProof {
  const { session, receivedAt, raw, userId } = request
  return { userId, sessionId: session.sessionId, finishedAt: receivedAt, timeMicros: micros,
    proofHash: raceProofHash(session, decodeRaceProof(session.sessionId, raw).controls),
    category: { trackId: session.trackId, revision: session.revision, physicsVersion: session.physicsVersion,
      car: session.setup.car, laps: session.setup.laps, mode: 'time-trial', difficulty: 'normal',
      build: replayBuildIdentity(session.setup), direction: 'forward', routeKind: 'circuit' },
    frames: [{ t: 0, x: 0, y: 0, z: 0, angle: 0, structureRunId: null },
      { t: micros / 1_000_000, x: 1, y: 0, z: 0, angle: 0, structureRunId: null }] }
}

async function finishRound(userId: string, micros: number, time: number, playerTuning?: PlayerTuning,
  drift?: Pick<VerifiedProof, 'driftPoints' | 'driftQuest'>) {
  const ref = { week, userId }
  const issued = await issuePartitionedCupRound(config, ref, () => time, undefined, playerTuning)
  const { sessionId } = requireFixture(issued.session)
  const raw = JSON.stringify({ version: 1, sessionId, controls: [[60, 0, 1, 0, 0]] })
  const job = await admitPartitionedCupProof(config, { ...ref, sessionId, raw }, () => time + 1000)
  const proofRef = { ...ref, jobId: job.id }
  await processPartitionedCupProof(config, proofRef, () => time + 2000, async request => ({ ...verifiedResult(request, micros), ...drift }))
  return { proofRef, issued, job }
}

it('recovers a pre-deploy proof and pins new entrants and restarts to its original verifier', async () => {
  await initializePartitionedCupSchedule(config, competitive, effectiveWindow, now)
  const first = await seedParticipant('111')
  const admitted = await admitPartitionedCupProof(config, first, () => first.receivedAt)
  const original = admitted.session.physicsVersion
  const ref = { userId: first.userId, week, jobId: admitted.id }
  const clock = () => first.receivedAt + 10
  vi.mocked(physicsVersion).mockImplementation(async pinned => pinned ?? 'b'.repeat(64))
  const newcomer = await issuePartitionedCupRound(config, { userId: '222', week }, clock)
  expect(newcomer.session?.physicsVersion).toBe(original)
  expect(rows.get('lifecycle-v1')?.physicsVersion).toBe(original)
  const verify = vi.fn(async (request: ReplayWorkerRequest) => verifiedResult(request, 200_000))
  await processPartitionedCupProof(config, ref, clock, verify)
  expect(verify).toHaveBeenCalledWith(expect.objectContaining({ session: admitted.session, receivedAt: first.receivedAt }))
  const completed = await commitPartitionedCupOutcome(config, ref)
  const restarted = await restartPartitionedCup(config, ref, completed.attempt.id, clock)
  expect(restarted.attempt.physicsVersion).toBe(original)
  expect((await issuePartitionedCupRound(config, ref, clock)).session?.physicsVersion).toBe(original)
  await expect(finalizePartitionedCup(config, week, () => effectiveWindow.endsAt)).resolves.toEqual([200])
})

it('holds an admitted proof for recovery until the exact verifier becomes available', async () => {
  await initializePartitionedCupSchedule(config, competitive, effectiveWindow, now)
  const first = await seedParticipant('111')
  const admitted = await admitPartitionedCupProof(config, first, () => first.receivedAt)
  const ref = { userId: first.userId, week, jobId: admitted.id }
  vi.mocked(physicsVersion).mockRejectedValueOnce(new Error('Missing original verifier'))
  const verify = vi.fn(async (request: ReplayWorkerRequest) => verifiedResult(request, 100_000))
  const close = () => effectiveWindow.endsAt
  await expect(processPartitionedCupProof(config, ref, close, verify)).rejects.toThrow('Missing original verifier')
  expect(verify).not.toHaveBeenCalled()
  expect(rows.get(admitted.id)?.verification).toMatchObject({ kind: 'retry' })
  await expect(finalizePartitionedCup(config, week, close)).rejects.toMatchObject({ status: 409 })
  const later = () => close() + 60_000
  await recoverPartitionedCup(config, week, later, (settings, proof, clock) => processPartitionedCupProof(settings, proof, clock, verify))
  expect(verify).toHaveBeenCalledOnce()
  await expect(finalizePartitionedCup(config, week, later)).resolves.toEqual([100])
})

it('allows ten Cup starts including abandoned runs and refreshes five retries only on a new run', async () => {
  await initializePartitionedCupSchedule(config, competitive, effectiveWindow, now)
  const ref = { userId: '111', week }
  let time = effectiveWindow.startsAt + 10_000
  const clock = () => time
  const view = () => readOfficialAttemptView(config, ref, time, effectiveWindow.endsAt)
  expect(await view()).toBeNull()
  for (let start = 1; start <= 10; start++) {
    let row = await issuePartitionedCupRound(config, ref, clock)
    const id = row.attempt.id
    expect(await view()).toMatchObject({ remainingStarts: 10 - start, remainingRestarts: 5 })
    for (let retry = 1; retry <= 5; retry++) {
      const previous = requireFixture(row.session).sessionId
      row = await issuePartitionedCupRound(config, ref, clock, previous)
      expect(await issuePartitionedCupRound(config, ref, clock, previous)).toEqual(row)
      expect(await view()).toMatchObject({ remainingStarts: 10 - start, remainingRestarts: 5 - retry })
      if (start === 7 && retry === 3) expect(rows.get(verifiedCupScoreAddress(ref.userId, week).id)).toMatchObject({ timeMs: 100 })
    }
    await expect(issuePartitionedCupRound(config, ref, clock, requireFixture(row.session).sessionId))
      .rejects.toThrow('No Cup restarts remaining')
    if (start === 1) await abandonPartitionedCup(config, ref, id)
    else {
      const round = await finishRound(ref.userId, 100_000, time)
      await commitPartitionedCupOutcome(config, round.proofRef)
    }
    time += 4000
    if (start === 10) {
      await expect(restartPartitionedCup(config, ref, id, clock)).rejects.toThrow('No Cup starts remaining')
      expect(await view()).toMatchObject({ status: 'complete', remainingStarts: 0 })
      break
    }
    const fresh = await restartPartitionedCup(config, ref, id, clock)
    expect(fresh).toMatchObject({ issuedCount: start * 6, restartsUsed: 0 })
    expect(await restartPartitionedCup(config, ref, id, clock)).toEqual(fresh)
  }
})

it('commits best, terminal proof and one completion intent together; restarts improve monotonically and closure freezes ties', async () => {
  await initializePartitionedCupSchedule(config, competitive, effectiveWindow, now)
  const time = effectiveWindow.startsAt + 10_000
  const first = await finishRound('111', 200_000, time)
  const completed = await commitPartitionedCupOutcome(config, first.proofRef)
  const best = verifiedCupScoreAddress('111', week)
  expect(rows.get(best.id)).toMatchObject({ timeMs: 200 })
  expect(rows.get(first.proofRef.jobId)).toMatchObject({ resolution: { kind: 'projected' } })
  const intent = () => [...rows.values()].filter(row => row.kind === 'cup-completion-intent' && row.userId === '111')
  expect(intent()).toHaveLength(1)
  await commitPartitionedCupOutcome(config, first.proofRef)
  expect(intent()).toHaveLength(1)
  await restartPartitionedCup(config, first.proofRef, completed.attempt.id, () => time + 4000)
  const improved = await finishRound('111', 100_000, time + 5000)
  const restarted = await commitPartitionedCupOutcome(config, improved.proofRef)
  expect(rows.get(best.id)).toMatchObject({ timeMs: 100 })
  expect(intent()).toHaveLength(1)
  await restartPartitionedCup(config, first.proofRef, restarted.attempt.id, () => time + 8000)
  const slower = await finishRound('111', 300_000, time + 9000)
  await commitPartitionedCupOutcome(config, slower.proofRef)
  expect(rows.get(best.id)).toMatchObject({ timeMs: 100 })
  const other = await finishRound('222', 100_000, time)
  await commitPartitionedCupOutcome(config, other.proofRef)
  await expect(finalizePartitionedCup(config, week, () => effectiveWindow.endsAt)).resolves.toEqual([100, 100])
  await withdrawPartitionedCup(config, other.proofRef)
  await expect(finalizePartitionedCup(config, week, () => effectiveWindow.endsAt + 1)).resolves.toEqual([100, 100])
})

it('recovers one Forge level after an in-season finish of a Cup first completed before the season', async () => {
  const earlyWindow = { ...effectiveWindow, startsAt: FORGE_PASS.startsAt - 86_400_000 }
  await initializePartitionedCupSchedule(config, competitive, earlyWindow, now)
  const beforeSeason = earlyWindow.startsAt + 10_000
  const first = await finishRound('111', 100_000, beforeSeason)
  const completed = await commitPartitionedCupOutcome(config, first.proofRef)
  const intent = () => requireFixture([...rows.values()].find(row => row.kind === 'cup-completion-intent' && row.userId === '111'))
  expect(intent()).not.toHaveProperty('forgeAcceptedAt')

  await restartPartitionedCup(config, first.proofRef, completed.attempt.id, () => FORGE_PASS.startsAt)
  const duringSeason = await finishRound('111', 200_000, FORGE_PASS.startsAt)
  await commitPartitionedCupOutcome(config, duringSeason.proofRef)
  await commitPartitionedCupOutcome(config, duringSeason.proofRef)
  expect(intent().forgeAcceptedAt).toBe(FORGE_PASS.startsAt + 1000)
  expect(rows.get(verifiedCupScoreAddress('111', week).id)?.timeMs).toBe(100)

  let progress = createProgress('111', now)
  const grant = vi.spyOn(progressRepository, 'changeFencedProgress').mockImplementation(async (_config, _user, change) => {
    progress = change(progress)
    return progress
  })
  try {
    const closed = effectiveWindow.endsAt + 300_000
    await finalizePartitionedCup(config, week, () => closed)
    await settlePodium(config, '111', week, 'normal', closed)
    await settlePodium(config, '111', week, 'normal', closed)
    expect(progress.forgePass).toMatchObject({ days: [], cups: [week] })
    expect(forgeLevel(progress.forgePass)).toBe(1)
  } finally {
    grant.mockRestore()
  }
})

it('resolves the authoritative shifted window without touching legacy storage and rejects inconsistent gate data', async () => {
  const manifest = await initializePartitionedCupSchedule(config, snapshot, effectiveWindow, now)
  const selection = { schemaVersion: 1 as const, source: 'published' as const, revision: manifest.revision, snapshot: manifest.snapshot }
  await expect(withEffectiveCupWindow(config, selection)).resolves.toMatchObject({ ...selection, effectiveWindow, calendarAdjusted: true })
  await expect(withEffectiveCupWindow(config, { ...selection, source: 'bundled' })).rejects.toThrow('requires a published selection')
  const gate = requireFixture(rows.get('lifecycle-v1'))
  rows.set(gate.id, { ...gate, effectiveWindow: { startsAt: snapshot.startsAt, endsAt: snapshot.endsAt + 86400000 } })
  await expect(withEffectiveCupWindow(config, selection)).rejects.toThrow('Invalid partitioned Cup effective window')
  rows.set(gate.id, { ...gate, revision: digest('different-selection') })
  await expect(withEffectiveCupWindow(config, selection)).rejects.toThrow('selection and gate disagree')
  rows.delete(gate.id)
  await expect(withEffectiveCupWindow(config, selection)).rejects.toThrow('selection and gate disagree')
  expect(vi.mocked(cosmosContainer).mock.calls.every(([, name]) => name === 'cups')).toBe(true)
})

it('uses the same owner-only attempt response and reconciles verified work after cutoff', async () => {
  await initializePartitionedCupSchedule(config, competitive, effectiveWindow, now)
  const time = effectiveWindow.endsAt - 5000
  const ref = { week, userId: '111' }
  await expect(readOfficialAttemptView(config, ref, time, effectiveWindow.endsAt)).resolves.toBeNull()
  const issued = await issuePartitionedCupRound(config, ref, () => time)
  const session = requireFixture(issued.session)
  const before = await readOfficialAttemptView(config, ref, time, effectiveWindow.endsAt)
  expect(before).toMatchObject({ status: 'issued', attemptId: issued.attempt.id, session: { sessionId: session.sessionId } })
  expect(before?.session).not.toHaveProperty('userId')
  const raw = JSON.stringify({ version: 1, sessionId: session.sessionId, controls: [[60, 0, 1, 0, 0]] })
  const job = await admitPartitionedCupProof(config, { ...ref, sessionId: session.sessionId, raw }, () => time + 1000)
  await expect(readOfficialAttemptView(config, ref, effectiveWindow.endsAt, effectiveWindow.endsAt)).resolves.toMatchObject({ status: 'pending' })
  await processPartitionedCupProof(config, { ...ref, jobId: job.id }, () => time + 2000, async request => verifiedResult(request, 200_000))
  await resumePartitionedCupRound(config, ref, () => effectiveWindow.endsAt)
  const complete = await readOfficialAttemptView(config, ref, effectiveWindow.endsAt, effectiveWindow.endsAt)
  expect(complete).toMatchObject({ status: 'complete', roundTimesMs: [200] })
  expect(complete).not.toHaveProperty('session')
  expect(complete).not.toHaveProperty('userId')
  const retry = await submitPartitionedCupRound(config, { ...ref, sessionId: session.sessionId, raw }, () => effectiveWindow.endsAt + 1000)
  expect(publicProofStatus(retry)).toEqual({ sessionId: session.sessionId, status: 'verified', timeMs: 200 })
  await expect(readOfficialAttemptView(config, { ...ref, userId: '222' }, time, effectiveWindow.endsAt)).resolves.toBeNull()
})

function boardRequest(method: 'GET' | 'POST', responseMode?: string, body?: Record<string, unknown>, extra: Record<string, string> = {}) {
  return { method, headers: new Headers(), query: new URLSearchParams({ board: SOLO_WEEKLY_BOARD, difficulty: 'normal', week: String(week),
    ...(responseMode ? { response: responseMode } : {}), ...extra }), text: async () => JSON.stringify(body) } as unknown as HttpRequest
}
const boardContext = { error: vi.fn() } as unknown as InvocationContext

function mixedReadRequest(revision: string, mixedContract?: string): HttpRequest {
  return { method: 'POST', headers: new Headers(), query: new URLSearchParams(mixedContract ? { mixedContract } : {}),
    text: async () => JSON.stringify({ protocol: 1, action: 'read', week, revision }) } as unknown as HttpRequest
}

it('publishes one mixed completion and improves the best by calibrated score across ordered attempts', async () => {
  const secondTrack = `official-event-${digest('mixed-drift-course')}`
  const secondContent = JSON.stringify({ id: secondTrack, origin: 'seeded', lighting: 'day', routeKind: 'circuit' })
  const secondCourse = { trackId: secondTrack, content: secondContent, contentDigest: digest(secondContent) }
  vi.mocked(readRemoteCupCourse).mockImplementation(async (_config, id) => id === trackId ? course : secondCourse)
  const calibration = { raceMicros: 1_000_000, driftPoints: 500, driftSeconds: 30 }
  const settings = { laps: 1, lighting: 'day', weather: 'clear' } as const
  const mixedCup: CupSnapshot = { ...competitive, scoring: MIXED_CUP_SCORING, calibration,
    trackIds: [trackId, secondTrack], roundSettings: [settings, settings] }
  const manifest = await initializePartitionedCupSchedule(config, mixedCup, effectiveWindow, now)
  await expect(cupOfficialAttemptHandler(mixedReadRequest(manifest.revision), boardContext)).resolves.toMatchObject({ status: 426 })
  await expect(cupOfficialAttemptHandler(mixedReadRequest(manifest.revision, '1'), boardContext)).resolves.toMatchObject({ status: 200 })
  const ref = { week, userId: '222' }
  const start = effectiveWindow.startsAt + 10_000
  const address = verifiedCupScoreAddress(ref.userId, week)
  const intents = () => [...rows.values()].filter(row => row.kind === 'cup-completion-intent')
  const race = await finishRound(ref.userId, 1_000_000, start)
  expect(race.issued.session?.setup.cup).not.toHaveProperty('driftSeconds')
  await commitPartitionedCupOutcome(config, race.proofRef)
  expect(rows.has(address.id)).toBe(false)
  expect(intents()).toHaveLength(0)
  const driftQuest = { clean: true, skill: true, hunterPoints: 2 }
  const drift = await finishRound(ref.userId, 1_000_000, start + 5000, undefined, { driftPoints: 500, driftQuest })
  expect(drift.issued.session?.setup.cup).toMatchObject({ roundIndex: 1, driftSeconds: 30 })
  const completed = await commitPartitionedCupOutcome(config, drift.proofRef)
  const receipt = requireFixture(completed.receipts[1]).receipt
  expect(receipt.driftQuest).toEqual(driftQuest)
  expect(intents()).toMatchObject([{ driftRounds: [{ score: 500, car: completed.attempt.car, driftQuest }] }])
  const changed = { ...receipt, driftQuest: { ...driftQuest, hunterPoints: 3 } }
  expect(sameCupRoundReceipt(receipt, changed)).toBe(false)
  expect(validCupRoundReceipt({ ...requireFixture(completed.receipts[0]).receipt, driftQuest })).toBe(false)
  expect(validCupRoundReceipt({ ...receipt, driftQuest: { ...driftQuest, hunterPoints: 6 } })).toBe(false)
  expect(rows.get(address.id)).toMatchObject({ ...mixedCupScore(calibration, 1_000_000, 500), scoring: MIXED_CUP_SCORING })
  await expect(readOfficialAttemptView(config, ref, start + 8000, effectiveWindow.endsAt)).resolves.toMatchObject({ status: 'complete',
    scoring: MIXED_CUP_SCORING, mixedRoundResults: [{ kind: 'race', timeMicros: 1_000_000 }, { kind: 'drift', score: 500 }] })
  const otherCalibration = { ...mixedCup, calibration: { ...calibration, driftPoints: 501 } }
  expect(() => assertCupScoringManifest(completed, otherCalibration, manifest.revision)).toThrow('differs from its manifest')
  await restartPartitionedCup(config, ref, completed.attempt.id, () => start + 9000)
  const slowerRace = await finishRound(ref.userId, 2_000_000, start + 10_000)
  await commitPartitionedCupOutcome(config, slowerRace.proofRef)
  const betterDrift = await finishRound(ref.userId, 2_000_000, start + 15_000, undefined, { driftPoints: 6000 })
  await commitPartitionedCupOutcome(config, betterDrift.proofRef)
  const best = mixedCupScore(calibration, 2_000_000, 6000)
  expect(rows.get(address.id)).toMatchObject({ ...best, scoring: MIXED_CUP_SCORING })
  expect(intents()).toHaveLength(1)
  const board = decodeCupLeaderboard((await cupLeaderboardHandler(boardRequest('GET'), boardContext)).jsonBody)
  expect(board).toMatchObject({ ranking: MIXED_CUP_SCORING, personalRank: 1, personalBest: { mixedPoints: best.points } })
  await expect(readVerifiedLeaderGhost(config, { viewer: ref.userId, configuration: { schemaVersion: 1, source: 'published',
    snapshot: mixedCup, revision: manifest.revision }, roundIndex: 0 })).resolves.toBeNull()
  await expect(finalizePartitionedCup(config, week, () => effectiveWindow.endsAt)).resolves.toEqual([best.timeMs])
})

it('freezes the chosen build across two official rounds and publishes only the best complete run build', async () => {
  const secondTrack = `official-event-${digest('second-tuned-course')}`
  const secondContent = JSON.stringify({ id: secondTrack, origin: 'seeded', lighting: 'night', routeKind: 'circuit' })
  const secondCourse = { trackId: secondTrack, content: secondContent, contentDigest: digest(secondContent) }
  vi.mocked(readRemoteCupCourse).mockImplementation(async (_config, id) => id === trackId ? course : secondCourse)
  const tunedCup: CupSnapshot = { ...competitive, scoring: TUNED_CUP_SCORING,
    trackIds: [trackId, secondTrack], roundSettings: [{ laps: 1, lighting: 'day', weather: 'clear' }, { laps: 1, lighting: 'night', weather: 'clear' }] }
  const manifest = await initializePartitionedCupSchedule(config, tunedCup, effectiveWindow, now)
  const ref = { week, userId: '222' }
  const firstTuning = { revision: TUNED_CUP_TUNING_REVISION, allocation: { speed: 8, acceleration: 8, handling: 3, braking: 3, offroad: 3 } }
  const nextTuning = { ...firstTuning, allocation: { speed: 5, acceleration: 5, handling: 5, braking: 5, offroad: 5 } }
  const time = effectiveWindow.startsAt + 10_000
  await expect(issuePartitionedCupRound(config, ref, () => time)).rejects.toMatchObject({ status: 400 })
  const first = await finishRound(ref.userId, 100_000, time, firstTuning)
  expect(first.issued.session?.setup.playerTuning).toEqual(firstTuning)
  const verified = verifiedResult({ ...first.job, content: courseContent }, 100_000)
  expect(() => verifiedRound(first.job, { ...verified, category: { ...verified.category, build: 'stock' } }, 1)).toThrow('differs from the admitted proof')
  await commitPartitionedCupOutcome(config, first.proofRef)
  await expect(issuePartitionedCupRound(config, ref, () => time + 5000, undefined, nextTuning)).rejects.toMatchObject({ status: 409 })
  const second = await finishRound(ref.userId, 100_000, time + 5000)
  expect(second.issued.session?.setup.playerTuning).toEqual(firstTuning)
  const completed = await commitPartitionedCupOutcome(config, second.proofRef)
  const { playerTuning: _tuning, ...untunedAttempt } = completed.attempt
  expect(() => assertCupScoringManifest({ ...completed, attempt: untunedAttempt }, tunedCup, manifest.revision)).toThrow('differs from its manifest')
  const address = verifiedCupScoreAddress(ref.userId, week)
  expect(rows.get(address.id)).toMatchObject({ timeMs: 200, playerTuning: firstTuning })
  const fresh = await restartPartitionedCup(config, ref, completed.attempt.id, () => time + 10_000, nextTuning)
  expect(fresh.attempt.playerTuning).toEqual(nextTuning)
  const slowerFirst = await finishRound(ref.userId, 200_000, time + 11_000)
  await commitPartitionedCupOutcome(config, slowerFirst.proofRef)
  const slowerSecond = await finishRound(ref.userId, 200_000, time + 16_000)
  await commitPartitionedCupOutcome(config, slowerSecond.proofRef)
  expect(rows.get(address.id)).toMatchObject({ timeMs: 200, playerTuning: firstTuning })
  const result = await cupLeaderboardHandler(boardRequest('GET'), boardContext)
  expect(result.status).toBe(200)
  expect(result.jsonBody).toMatchObject({ entries: [{ timeMs: 200, playerTuning: firstTuning }], personalBest: { playerTuning: firstTuning } })
  expect(query.mock.calls.some(([spec]) => spec.query.includes('c.playerTuning'))).toBe(true)
  const configuration = { schemaVersion: 1 as const, source: 'published' as const, snapshot: tunedCup, revision: manifest.revision }
  const score = requireFixture(rows.get(address.id))
  expect(await readVerifiedLeaderGhost(config, { viewer: '111', configuration, roundIndex: 0 })).not.toBeNull()
  rows.set(address.id, { ...score, playerTuning: nextTuning })
  await expect(readVerifiedLeaderGhost(config, { viewer: '111', configuration, roundIndex: 0 })).rejects.toThrow('published receipt')
  rows.set(address.id, { ...score, moderated: true })
  const hidden = decodeCupLeaderboard((await cupLeaderboardHandler(boardRequest('GET'), boardContext)).jsonBody)
  expect(hidden?.entries[0]?.name).toBe('Hidden racer')
  expect(hidden?.entries[0]?.playerTuning).toBeUndefined()
})

it('serves the dedicated leaderboard, pins the verified ghost and hides it using the reported revision', async () => {
  const manifest = await initializePartitionedCupSchedule(config, competitive, effectiveWindow, now)
  const time = effectiveWindow.startsAt + 10000
  const leader = await finishRound('111', 100_000, time)
  await commitPartitionedCupOutcome(config, leader.proofRef)
  const other = await finishRound('222', 200_000, time)
  await commitPartitionedCupOutcome(config, other.proofRef)
  const address = verifiedCupScoreAddress('111', week)
  const score = requireFixture(rows.get(address.id))
  const configuration = { schemaVersion: 1 as const, source: 'published' as const, snapshot: competitive, revision: manifest.revision }
  const result = await cupLeaderboardHandler(boardRequest('GET'), boardContext)
  expect(result.status).toBe(200)
  expect(result.jsonBody).toMatchObject({ personalRank: 2, totalPlayers: 2, entries: [
    { name: 'Test racer', timeMs: 100, mine: false, moderation: { entryId: address.id, revision: cupRevision(score) } },
    { timeMs: 200, mine: true },
  ] })
  expect((await cupLeaderboardHandler(boardRequest('GET', 'rank'), boardContext)).jsonBody).toMatchObject({ rank: 2 })
  const ghost = requireFixture(await readVerifiedLeaderGhost(config, { viewer: '222', configuration, roundIndex: 0 }))
  expect(ghost).toMatchObject({ timeMs: 100, roundIndex: 0, trackId, projectionId: score.projectionId })
  await expect(readVerifiedLeaderGhost(config, { viewer: '222', configuration, roundIndex: 0, expectedProjectionId: digest('stale') })).rejects.toMatchObject({ status: 409 })
  const report = { cupWeek: week, cupBoardId: address.leaderboardId, trackId: address.id, revision: cupRevision(score) }
  const reported = await cupLeaderboardHandler(boardRequest('POST', undefined, { action: 'report', kind: 'cup-entry', reason: 'harassment', entryId: address.id, revision: report.revision }), boardContext)
  expect(reported.status).toBe(204)
  expect(safety.report).toHaveBeenCalledWith('222', address.id, expect.any(String), expect.objectContaining({ cupWeek: week, cupBoardId: address.leaderboardId }), expect.any(Number))
  await expect(readReportedCupReviewMetadata(config, report)).resolves.toMatchObject({ name: 'Test racer', _etag: score._etag })
  await expect(hideReportedCupContent(config, { ...report, revision: digest('stale') })).rejects.toMatchObject({ status: 409 })
  await hideReportedCupContent(config, report)
  await hideReportedCupContent(config, report)
  expect(await readReportedCupContent(config, report)).toMatchObject({ moderated: true, timeMs: 100 })
  await expect(readVerifiedLeaderGhost(config, { viewer: '222', configuration, roundIndex: 0 })).resolves.toBeNull()
  const hidden = await cupLeaderboardHandler(boardRequest('GET'), boardContext)
  expect(hidden.jsonBody).toMatchObject({ entries: [{ name: 'Hidden racer', timeMs: 100 }, { timeMs: 200 }], totalPlayers: 2 })
  expect((await cupLeaderboardHandler(boardRequest('POST', 'ack', { action: 'publish' }), boardContext)).status).toBe(426)
  expect((await cupLeaderboardHandler(boardRequest('POST', 'ack', { action: 'claim-reward' }), boardContext)).status).toBe(409)
  expect((await cupLeaderboardHandler(boardRequest('POST', 'ack', { action: 'withdraw' }), boardContext)).jsonBody).toEqual({ accepted: true, action: 'withdraw' })
  expect((await cupLeaderboardHandler(boardRequest('GET'), boardContext)).jsonBody).toMatchObject({ personalBest: null, personalRank: null, totalPlayers: 2, entries: [
    { timeMs: 100 }, { name: 'Anonymous racer', timeMs: 200, mine: false },
  ] })
  expect((await cupLeaderboardHandler(boardRequest('GET', 'rank'), boardContext)).jsonBody).toMatchObject({ rank: null })
  await expect(finalizePartitionedCup(config, week, () => effectiveWindow.endsAt)).resolves.toEqual([100, 200])
  expect(vi.mocked(cosmosContainer).mock.calls.every(([, name]) => name === 'cups')).toBe(true)
})

it('keeps the displayed rank and nearby ties aligned with dedicated Cup settlement after withdrawal and erasure', async () => {
  const racerReward = { id: 'comet', label: 'Comet', revision: 'a'.repeat(64), avatar: { car: 'green' as const, rarity: 'Common' as const } }
  const manifest = await initializePartitionedCupSchedule(config, competitive, effectiveWindow, now, racerReward)
  const start = effectiveWindow.startsAt + 10_000
  for (const [userId, timeMicros] of [['111', 200_000], ['222', 300_000], ['333', 200_000], ['444', 100_000]] as const) {
    const { proofRef } = await finishRound(userId, timeMicros, start)
    await commitPartitionedCupOutcome(config, proofRef)
  }
  await withdrawPartitionedCup(config, { userId: '111', week })
  const retired = requireFixture(rows.get(verifiedCupScoreAddress('111', week).id))
  rows.set('wrong-car', { ...retired, id: 'wrong-car', car: competitive.car === 'red' ? 'blue' : 'red', timeMs: 1 })
  rows.set('unranked', { ...retired, id: 'unranked', kind: 'official-cup-retired', timeMs: 1 })
  const active = await cupLeaderboardHandler(boardRequest('GET'), boardContext)
  const board = requireFixture(decodeCupLeaderboard(active.jsonBody))
  const anonymous = { name: 'Anonymous racer', car: competitive.car, timeMs: 200, points: 0, mine: false }
  expect(active.status).toBe(200)
  expect(board).toMatchObject({ personalRank: 4, totalPlayers: 4, personalBest: { timeMs: 300, mine: true } })
  expect(board.entries.map(entry => entry.timeMs)).toEqual([100, 200, 200, 300])
  expect((active.jsonBody as { entries: unknown[] }).entries).toContainEqual(anonymous)
  expect(board.neighbors).toEqual(expect.arrayContaining([{ ...anonymous, rank: 2 }, expect.objectContaining({ timeMs: 200, rank: 2 })]))
  expect(vi.mocked(cupLeaderboardAvatars).mock.lastCall?.[1].map(row => row.id)).not.toContain(retired.id)
  expect((await cupLeaderboardHandler(boardRequest('GET', 'rank'), boardContext)).jsonBody).toMatchObject({ rank: 4 })

  const closed = effectiveWindow.endsAt + 300_000
  await finalizePartitionedCup(config, week, () => closed)
  await expect(erasePartitionedCupStep(config, { userId: '111', week })).resolves.toBe(false)
  await expect(erasePartitionedCupStep(config, { userId: '111', week })).resolves.toBe(true)
  expect(rows.get(retired.id)).toMatchObject({ erased: true })
  vi.mocked(activeCupWeek).mockResolvedValue(week + 7)
  const historical = await cupLeaderboardHandler(boardRequest('GET'), boardContext)
  expect(historical.jsonBody).toEqual(active.jsonBody)
  expect((await cupLeaderboardHandler(boardRequest('GET', 'rank'), boardContext)).jsonBody).toMatchObject({ rank: 4 })
  read.mockClear()
  const placement = requireFixture(await claimPartitionedPlacement(config, { userId: '222', week }, closed))
  expect(read.mock.calls.filter(([id]) => id === 'manifest')).toHaveLength(1)
  expect(placement.configuration.revision).toBe(manifest.revision)
  expect(placement.racerReward).toEqual(racerReward)
  expect(placement.configuration).not.toHaveProperty('racerReward')
  expect(active.jsonBody).not.toHaveProperty('racerReward')
  let granted: PlayerProgress | undefined
  const grant = vi.spyOn(progressRepository, 'changeFencedProgress').mockImplementation(async (_config, _user, change) => {
    granted = change({ ownedOutfits: [] } as unknown as PlayerProgress)
    return granted
  })
  await settlePodium(config, '222', week, 'normal', closed)
  expect(releaseRacer).toHaveBeenCalledWith(racerReward)
  expect(vi.mocked(releaseRacer).mock.invocationCallOrder.at(-1)).toBeLessThan(grant.mock.invocationCallOrder.at(-1) ?? 0)
  expect(granted?.racerCards?.[0]?.racerReward).toEqual(racerReward)
  grant.mockRestore()
  const { entrants, faster } = frozenCupCounts(placement.frozenTimes, placement.timeMs)
  expect([faster + 1, entrants]).toEqual([board.personalRank, board.totalPlayers])
  expect(racerCardRarity(faster + 1, entrants)).toBe('Common')
})

it('ranks exact combined Race Cup times through personal best, leader replay and settlement', async () => {
  const courses = ['first', 'second', 'third'].map(name => {
    const id = `official-event-${digest(name)}`
    const content = JSON.stringify({ id, origin: 'seeded', lighting: 'day', routeKind: 'circuit' })
    return { trackId: id, content, contentDigest: digest(content) }
  })
  vi.mocked(readRemoteCupCourse).mockImplementation(async (_config, id) =>
    requireFixture(courses.find(candidate => candidate.trackId === id)))
  const settings = { laps: 1, lighting: 'day', weather: 'clear' } as const
  await initializePartitionedCupSchedule(config, { ...competitive, timing: 'microseconds',
    trackIds: courses.map(candidate => candidate.trackId), roundSettings: courses.map(() => settings) }, effectiveWindow, now)
  const start = effectiveWindow.startsAt + 10_000
  async function finishAttempt(userId: string, micros: readonly number[], startedAt: number) {
    for (const [index, time] of micros.entries()) {
      const { proofRef } = await finishRound(userId, time, startedAt + index * 5000)
      await commitPartitionedCupOutcome(config, proofRef)
    }
  }
  await finishAttempt('222', [20_000_490, 20_000_490, 20_000_490], start)
  await finishAttempt('111', [20_000_510, 20_000_510, 20_000_000], start)
  const leader = requireFixture(rows.get(verifiedCupScoreAddress('111', week).id))
  const bestAddress = verifiedCupScoreAddress('222', week)
  const firstBest = requireFixture(rows.get(bestAddress.id))
  expect(leader.timeMs).toBe(60_001.02)
  expect(firstBest.timeMs).toBe(60_001.47)
  const board = requireFixture(decodeCupLeaderboard((await cupLeaderboardHandler(boardRequest('GET'), boardContext)).jsonBody))
  expect(board).toMatchObject({ personalRank: 2, entries: [
    { timeMs: 60_001, timeMicros: 60_001_020 }, { timeMs: 60_001, timeMicros: 60_001_470, mine: true },
  ] })
  expect((await cupLeaderboardHandler(boardRequest('GET', 'rank'), boardContext)).jsonBody).toMatchObject({ rank: 2 })
  const ghostRequest = boardRequest('GET', 'verified-leader-ghost', undefined, { round: '0', rival: 'nearest' })
  expect((await cupLeaderboardHandler(ghostRequest, boardContext)).jsonBody).toMatchObject({
    leader: { timeMs: 60_001, projectionId: leader.projectionId },
  })

  const ref = { userId: '222', week }
  await restartPartitionedCup(config, ref, requireFixture(typeof firstBest.attemptId === 'string' ? firstBest.attemptId : undefined), () => start + 20_000)
  await finishAttempt('222', [20_000_500, 20_000_500, 20_000_300], start + 21_000)
  expect(rows.get(bestAddress.id)?.timeMs).toBe(60_001.3)
  await withdrawPartitionedCup(config, { userId: '111', week })
  const withdrawn = await cupLeaderboardHandler(boardRequest('GET'), boardContext)
  expect(withdrawn.jsonBody).toMatchObject({ personalRank: 2, entries: [
    { name: 'Anonymous racer', timeMs: 60_001, timeMicros: 60_001_020 }, { timeMs: 60_001, timeMicros: 60_001_300, mine: true },
  ] })
  const closed = effectiveWindow.endsAt + 300_000
  await expect(finalizePartitionedCup(config, week, () => closed)).resolves.toEqual([60_001.02, 60_001.3])
  const placement = requireFixture(await claimPartitionedPlacement(config, ref, closed))
  expect(frozenCupCounts(placement.frozenTimes, placement.timeMs)).toEqual({ entrants: 2, faster: 1 })
  expect((await readSeasonChampionship(config, ref.userId, closed)).mine?.results).toMatchObject([{ week, place: 2 }])
})

it('selects the closest faster verified Cup result without using tied or hidden targets', async () => {
  await initializePartitionedCupSchedule(config, competitive, effectiveWindow, now)
  const time = effectiveWindow.startsAt + 10_000
  for (const [player, elapsed] of [['111', 100_000], ['333', 150_000], ['444', 200_000], ['222', 200_000]] as const) {
    const round = await finishRound(player, elapsed, time)
    await commitPartitionedCupOutcome(config, round.proofRef)
  }

  const request = (rival?: string, extra: Record<string, string> = {}) =>
    cupLeaderboardHandler(boardRequest('GET', 'verified-leader-ghost', undefined, { round: '0', ...(rival ? { rival } : {}), ...extra }), boardContext)
  expect((await request()).jsonBody).toMatchObject({ leader: { timeMs: 100 } })
  expect((await request('leader')).jsonBody).toMatchObject({ rival: 'leader', leader: { timeMs: 100 } })
  const closest = requireFixture(rows.get(verifiedCupScoreAddress('333', week).id))
  expect((await request('nearest')).jsonBody).toMatchObject({ rival: 'nearest', leader: { timeMs: 150, projectionId: closest.projectionId } })
  expect((await request('personal')).jsonBody).toMatchObject({ leader: { timeMs: 200 } })
  expect((await request('nearest', { projection: digest('stale') })).status).toBe(409)
  expect((await request('arbitrary')).status).toBe(400)
  expect((await request('friend', { friendId: '111' })).status).toBe(400)

  rows.set(closest.id, { ...closest, moderated: true })
  expect((await request('nearest')).jsonBody).toMatchObject({ leader: { timeMs: 100 } })
  expect((await request('nearest', { projection: String(closest.projectionId) })).status).toBe(409)
  await withdrawPartitionedCup(config, { userId: '222', week })
  expect((await request('nearest')).jsonBody).toEqual({ leader: null, rival: 'nearest' })
  expect((await request('personal')).jsonBody).toEqual({ leader: null, rival: 'personal' })
})

it('pages around hidden racers and keeps a visible tied rival stable across reads', async () => {
  await initializePartitionedCupSchedule(config, competitive, effectiveWindow, now)
  const time = effectiveWindow.startsAt + 10_000
  const finish = async (racer: string, elapsed: number) => {
    const round = await finishRound(racer, elapsed, time)
    await commitPartitionedCupOutcome(config, round.proofRef)
    return requireFixture(rows.get(verifiedCupScoreAddress(racer, week).id))
  }
  await finish('222', 200_000)
  for (let i = 0; i < 8; i++) {
    const hidden = await finish(String(300 + i), 199_000 - i * 1000)
    rows.set(hidden.id, { ...hidden, moderated: true })
  }
  for (let i = 0; i < 7; i++) {
    const hidden = await finish(String(400 + i), 150_000)
    rows.set(hidden.id, { ...hidden, moderated: true })
  }
  const tied = [await finish('333', 150_000), await finish('444', 150_000)]
    .sort((a, b) => a.id.localeCompare(b.id))
  const first = requireFixture(tied[0])
  const other = requireFixture(tied[1])
  const request = (projection?: string) => cupLeaderboardHandler(boardRequest('GET', 'verified-leader-ghost', undefined,
    { round: '0', rival: 'nearest', ...(projection ? { projection } : {}) }), boardContext)
  expect((await request()).jsonBody).toMatchObject({ rival: 'nearest', leader: { projectionId: first.projectionId } })
  reverseTies = true
  expect((await request()).jsonBody).toMatchObject({ rival: 'nearest', leader: { projectionId: first.projectionId } })
  expect((await request(String(other.projectionId))).jsonBody).toMatchObject({ rival: 'nearest', leader: { projectionId: other.projectionId } })

  extraEmptyRivalPages = 50
  expect((await request()).status).toBe(503)
})

it('delivers a friend replay only while the opaque relationship is accepted and publicly visible', async () => {
  await initializePartitionedCupSchedule(config, competitive, effectiveWindow, now)
  const time = effectiveWindow.startsAt + 10_000
  const first = await finishRound('111', 100_000, time)
  await commitPartitionedCupOutcome(config, first.proofRef)
  const friendId = 'b4311ce9-984a-4f0a-9158-1e7b91a0b307'
  const id = `friends:${digest('222')}`
  const score = requireFixture(rows.get(verifiedCupScoreAddress('111', week).id))
  const friendship = { id, cupId, _etag: 'friends', kind: 'friend-list', userId: 'friendship-registry-v1', owner: '222', day: 0, sent: 0 }
  const friend = (state: string) => ({ ...friendship, edges: [{ id: friendId, peer: '111', state, createdAt: time }] })
  const request = () => cupLeaderboardHandler(boardRequest('GET', 'verified-leader-ghost', undefined,
    { round: '0', rival: 'friend', friendId }), boardContext)
  rows.set(id, friend('outgoing'))
  expect((await request()).jsonBody).toEqual({ leader: null, rival: 'friend' })
  rows.set(id, friend('accepted'))
  const selected = await request()
  expect(selected.jsonBody).toMatchObject({ rival: 'friend', leader: { timeMs: 100, projectionId: score.projectionId } })
  expect(selected.jsonBody).not.toHaveProperty('leader.userId')

  safety.suspendedAmong.mockResolvedValueOnce(new Set([String(score.creatorKey)]))
  expect((await request()).jsonBody).toEqual({ leader: null, rival: 'friend' })
  safety.blocked.mockImplementationOnce(async () => []).mockResolvedValueOnce([{ key: creatorSafetyKey('222') }])
  expect((await request()).jsonBody).toEqual({ leader: null, rival: 'friend' })
  rows.delete(id)
  expect((await request()).jsonBody).toEqual({ leader: null, rival: 'friend' })
})

it('offers a public ghost for a racer tied with a retired first-place finish', async () => {
  const manifest = await initializePartitionedCupSchedule(config, competitive, effectiveWindow, now)
  const time = effectiveWindow.startsAt + 10_000
  const first = await finishRound('111', 100_000, time)
  const tied = await finishRound('222', 100_000, time)
  await commitPartitionedCupOutcome(config, first.proofRef)
  await commitPartitionedCupOutcome(config, tied.proofRef)
  await withdrawPartitionedCup(config, first.proofRef)
  const configuration = { schemaVersion: 1 as const, source: 'published' as const, snapshot: competitive, revision: manifest.revision }
  const publicScore = requireFixture(rows.get(verifiedCupScoreAddress('222', week).id))
  await expect(readVerifiedLeaderGhost(config, { viewer: '222', configuration, roundIndex: 0 }))
    .resolves.toMatchObject({ timeMs: 100, projectionId: publicScore.projectionId })
})

it('erases a completed player and replay payloads without changing frozen ranks or authorizing rewards', async () => {
  await initializePartitionedCupSchedule(config, competitive, effectiveWindow, now)
  const time = effectiveWindow.startsAt + 10_000
  const ref = { userId: '111', week }
  const first = await finishRound(ref.userId, 100_000, time)
  await commitPartitionedCupOutcome(config, first.proofRef)
  const other = await finishRound('222', 200_000, time)
  await commitPartitionedCupOutcome(config, other.proofRef)
  const closed = effectiveWindow.endsAt + 300_000
  await expect(claimPartitionedPlacement(config, ref, closed)).rejects.toThrow('finalized')
  await expect(finalizePartitionedCup(config, week, () => closed)).resolves.toEqual([100, 200])
  await expect(claimPartitionedPlacement(config, ref, closed)).resolves.toMatchObject({ timeMs: 100, frozenTimes: [100, 200] })
  await withdrawPartitionedCup(config, ref)
  const configuration = { schemaVersion: 1 as const, source: 'published' as const, snapshot: competitive, revision: cupSnapshotRevision(competitive) }
  await expect(readVerifiedLeaderGhost(config, { viewer: '222', configuration, roundIndex: 0 })).resolves.toBeNull()
  await expect(claimPartitionedPlacement(config, ref, closed)).resolves.toMatchObject({ timeMs: 100 })
  await expect(erasePartitionedCupStep(config, ref)).resolves.toBe(false)
  await expect(erasePartitionedCupStep(config, ref)).resolves.toBe(true)
  expect(markCupOwnerErasure).toHaveBeenCalledWith(config, ref, true)
  expect(rows.get(participantId(ref))).toMatchObject({ kind: 'official-cup-erasure' })
  expect(rows.get(verifiedCupScoreAddress(ref.userId, week).id)).toMatchObject({ kind: 'casual-cup-withdrawn-rank', erased: true, timeMs: 100 })
  expect([...rows.values()].filter(row => row.userId === ref.userId)).toHaveLength(0)
  await expect(claimPartitionedPlacement(config, ref, closed)).resolves.toBeNull()
  await expect(finalizePartitionedCup(config, week, () => closed)).resolves.toEqual([100, 200])
  await expect(issuePartitionedCupRound(config, ref, () => time)).rejects.toMatchObject({ status: 410 })
  await expect(claimPartitionedPlacement(config, { userId: '222', week }, closed)).resolves.toMatchObject({ timeMs: 200 })
})

it('fences an owner whose first attempt never committed and rejects a stale issuer CAS', async () => {
  await initializePartitionedCupSchedule(config, competitive, effectiveWindow, now)
  const ref = { userId: '111', week }
  const repository = createCupRepository(config, week)
  const stale = requireFixture(await readPartitionedCupGate(repository, week))
  await expect(erasePartitionedCupStep(config, ref)).resolves.toBe(true)
  await expect(commitPartitionedCupMutation(repository, stale, stale.document.state, [])).resolves.toBe(false)
  await expect(issuePartitionedCupRound(config, ref, () => effectiveWindow.startsAt + 1000)).rejects.toMatchObject({ status: 410 })
})

it('routes closed dedicated Cup claims through the existing settlement and preserves both response contracts', async () => {
  await initializePartitionedCupSchedule(config, competitive, effectiveWindow, now)
  const claim = (mode?: string) => cupLeaderboardHandler(boardRequest('POST', mode, { action: 'claim-reward' }), boardContext)
  expect((await claim('ack')).status).toBe(409)
  expect(settlePodium).not.toHaveBeenCalled()
  vi.mocked(activeCupWeek).mockResolvedValue(week + 7)
  vi.mocked(settlePodium).mockResolvedValue(null)
  expect((await claim('ack')).status).toBe(409)
  vi.mocked(settlePodium).mockResolvedValue('red:s1-common')
  const ack = await claim('ack')
  expect(ack.status).toBe(200)
  expect(ack.jsonBody).toEqual({ accepted: true, action: 'claim-reward', weeklyReward: 'red:s1-common' })
  expect(settlePodium).toHaveBeenLastCalledWith(config, '222', week, 'normal', expect.any(Number))
  const combined = await claim()
  expect(combined.status).toBe(200)
  expect(combined.jsonBody).toMatchObject({ entries: [], weeklyReward: 'red:s1-common' })
})

it('prunes only mature frozen replay artifacts and retains terminal retries and reward evidence', async () => {
  await initializePartitionedCupSchedule(config, competitive, effectiveWindow, now)
  const first = await finishRound('111', 100_000, effectiveWindow.startsAt + 10000)
  const { proofRef } = first
  const mature = effectiveWindow.endsAt + CUP_REPLAY_RETENTION_MS
  const job = requireFixture(rows.get(proofRef.jobId))
  const ghosts = () => [...rows.values()].filter(row => row.kind === 'official-cup-round-ghost')
  await expect(prunePartitionedCupArtifactStep(config, week, mature)).resolves.toBe(false)
  expect(rows.get(proofRef.jobId)?.raw).toBe(job.raw)
  expect(ghosts()).toHaveLength(1)
  await commitPartitionedCupOutcome(config, proofRef)
  await finalizePartitionedCup(config, week, () => effectiveWindow.endsAt)
  await expect(prunePartitionedCupArtifactStep(config, week, mature - 1)).resolves.toBe(false)
  expect(ghosts()).toHaveLength(1)
  await expect(prunePartitionedCupArtifactStep(config, week, mature)).resolves.toBe(false)
  expect(ghosts()).toHaveLength(0)
  expect(rows.get(proofRef.jobId)).toMatchObject({ raw: '', tapePruned: true, fingerprint: job.fingerprint,
    resolution: { kind: 'projected' } })
  await expect(prunePartitionedCupArtifactStep(config, week, mature)).resolves.toBe(true)
  expect(rows.get('lifecycle-v1')).toMatchObject({ artifactRetentionComplete: true })
  const { sessionId } = requireFixture(first.issued.session)
  const raw = JSON.stringify({ version: 1, sessionId, controls: [[60, 0, 1, 0, 0]] })
  const retry = await submitPartitionedCupRound(config, { ...proofRef, sessionId, raw }, () => mature)
  expect(publicProofStatus(retry)).toEqual({ sessionId, status: 'verified', timeMs: 100 })
  await expect(admitPartitionedCupProof(config, { ...proofRef, sessionId, raw: raw.replace('[[60,', '[[61,') },
    () => mature)).rejects.toMatchObject({ status: 409 })
  await expect(claimPartitionedPlacement(config, proofRef, mature)).resolves.toMatchObject({ timeMs: 100, frozenTimes: [100] })
  await expect(erasePartitionedCupStep(config, proofRef)).resolves.toBe(false)
  await expect(erasePartitionedCupStep(config, proofRef)).resolves.toBe(true)
  expect(rows.has(proofRef.jobId)).toBe(false)
  expect(rows.get('lifecycle-v1')).toMatchObject({ artifactRetentionComplete: true })
})

it('corrects a dedicated Cup display title without changing the certified selection or active window', async () => {
  const manifest = await initializePartitionedCupSchedule(config, competitive, effectiveWindow, now)
  const revisionRow = structuredClone(rows.get(`revision:${manifest.revision}`))
  const command = { week, revision: manifest.revision, expectedTitle: manifest.snapshot.title, title: 'Corrected Cup' }
  await expect(renamePublishedCup(config, command, effectiveWindow.startsAt)).rejects.toMatchObject({ status: 409 })
  await expect(renamePublishedCup(config, command, now)).resolves.toMatchObject({ revision: manifest.revision, snapshot: manifest.snapshot, displayTitle: 'Corrected Cup' })
  expect(rows.get(`revision:${manifest.revision}`)).toEqual(revisionRow)
  expect(rows.get('lifecycle-v1')).toMatchObject({ revision: manifest.revision, effectiveWindow })
  await expect(renamePublishedCup(config, command, now)).rejects.toMatchObject({ status: 409 })
  await expect(readCupManifest(config, week)).resolves.toMatchObject({ displayTitle: 'Corrected Cup' })
})

const monster: CupReward = { skinId: 'green:monster-truck', topRank: 3 }

async function scheduledRewardFixture(extraReward?: CupReward) {
  const green: CupSnapshot = { ...competitive, car: 'green', reward: 'green:world-cup-racer',
    podiumReward: 'green:podium-racer', extraReward }
  const manifest = await initializePartitionedCupSchedule(config, green, effectiveWindow, now)
  rows.set(CUP_SCHEDULE_LOCK_ID, { id: CUP_SCHEDULE_LOCK_ID, cupId, _etag: String(++version),
    kind: 'cup-schedule-lock', ttl: -1, tail: { week, endsAt: effectiveWindow.endsAt } })
  return { manifest, command: { action: 'edit-podium-reward', confirmed: true, week, revision: manifest.revision,
    expectedReward: extraReward ?? null, reward: monster } }
}

it('adds, changes and removes a scheduled podium skin without changing its competition or revision record', async () => {
  const { manifest, command } = await scheduledRewardFixture()
  const revisionRow = structuredClone(rows.get(`revision:${manifest.revision}`))
  await expect(editScheduledCupReward(config, command, () => now)).resolves.toMatchObject({
    revision: manifest.revision, snapshot: manifest.snapshot, rewardOverride: monster })
  await expect(readCupManifest(config, week)).resolves.toMatchObject({ rewardOverride: monster })
  const changed = { ...monster, topRank: 1 }
  const narrowed = await editScheduledCupReward(config, { ...command, expectedReward: monster, reward: changed }, () => now)
  expect(cupExtraReward(narrowed)).toEqual(changed)
  const removed = await editScheduledCupReward(config, { ...command, expectedReward: changed, reward: null }, () => now)
  expect(cupExtraReward(removed)).toBeUndefined()
  expect(removed).toMatchObject({ revision: manifest.revision, snapshot: manifest.snapshot, rewardOverride: null })
  expect(rows.get(`revision:${manifest.revision}`)).toEqual(revisionRow)
  expect(rows.get('lifecycle-v1')).toMatchObject({ revision: manifest.revision, effectiveWindow, state: newCupLifecycle(week) })
  expect(rows.get(CUP_SCHEDULE_LOCK_ID)).not.toHaveProperty('token')
})

it('removes a certified snapshot reward only through explicit override metadata', async () => {
  const { manifest, command } = await scheduledRewardFixture(monster)
  const updated = await editScheduledCupReward(config, { ...command, reward: null }, () => now)
  expect(updated.snapshot.extraReward).toEqual(monster)
  expect(updated.revision).toBe(manifest.revision)
  expect(cupExtraReward(updated)).toBeUndefined()
  expect(cupExtraReward(requireFixture(await readCupManifest(config, week)))).toBeUndefined()
})

it('rejects stale reward selections and incompatible or unconfirmed changes without modifying the prize', async () => {
  const { command } = await scheduledRewardFixture()
  const original = structuredClone(rows.get('manifest'))
  await expect(editScheduledCupReward(config, { ...command, expectedReward: monster }, () => now)).rejects.toMatchObject({ status: 409 })
  await expect(editScheduledCupReward(config, { ...command, revision: 'a'.repeat(64) }, () => now)).rejects.toMatchObject({ status: 409 })
  await expect(editScheduledCupReward(config, { ...command, reward: { skinId: 'yellow:vintage', topRank: 3 } }, () => now)).rejects.toMatchObject({ status: 400 })
  await expect(editScheduledCupReward(config, { ...command, reward: { ...monster, topRank: 4 } }, () => now)).rejects.toMatchObject({ status: 400 })
  await expect(editScheduledCupReward(config, { ...command, confirmed: false }, () => now)).rejects.toMatchObject({ status: 400 })
  expect(rows.get('manifest')).toEqual(original)
  expect(rows.get(CUP_SCHEDULE_LOCK_ID)).not.toHaveProperty('token')
})

it.each([-300_000, 0, 1_000, 7 * 86_400_000])('rejects a reward edit at effective start offset %s', async offset => {
  const { command } = await scheduledRewardFixture()
  const original = structuredClone(rows.get('manifest'))
  await expect(editScheduledCupReward(config, command, () => effectiveWindow.startsAt + offset)).rejects.toMatchObject({ status: 409 })
  expect(rows.get('manifest')).toEqual(original)
})

it('rechecks the effective cutoff immediately before committing a reward change', async () => {
  const { command } = await scheduledRewardFixture()
  const original = structuredClone(rows.get('manifest'))
  const clock = vi.fn(() => effectiveWindow.startsAt - 300_000).mockReturnValueOnce(now)
  await expect(editScheduledCupReward(config, command, clock)).rejects.toMatchObject({ status: 409 })
  expect(rows.get('manifest')).toEqual(original)
})

it('rejects reward edits with a closed manifest or pending gate writer', async () => {
  const { command } = await scheduledRewardFixture()
  const original = requireFixture(rows.get('manifest'))
  rows.set('manifest', { ...original, admission: 'closed' })
  await expect(editScheduledCupReward(config, command, () => now)).rejects.toMatchObject({ status: 409 })
  rows.set('manifest', original)
  const repository = createCupRepository(config, week)
  const gate = requireFixture(await readPartitionedCupGate(repository, week))
  const state = requireFixture(reserveCupWriter(gate.document.state, { token: 'a'.repeat(32), week, purpose: 'score' }))
  await expect(commitPartitionedCupMutation(repository, gate, state, [])).resolves.toBe(true)
  await expect(editScheduledCupReward(config, command, () => now)).rejects.toMatchObject({ status: 409 })
  expect(rows.get('manifest')).toEqual(original)
})

it('releases the schedule mutex after a definitive gate CAS conflict without changing the reward', async () => {
  const { command } = await scheduledRewardFixture()
  const original = structuredClone(rows.get('manifest'))
  const commitBatch = requireFixture(batch.getMockImplementation())
  batch.mockImplementation(async (operations: Operation[], partition: string) => {
    if (operations.some(operation => operation.id === 'manifest')) {
      const gate = requireFixture(rows.get('lifecycle-v1'))
      rows.set('lifecycle-v1', { ...gate, _etag: String(++version) })
    }
    return commitBatch(operations, partition)
  })
  await expect(editScheduledCupReward(config, command, () => now)).rejects.toMatchObject({ status: 409 })
  expect(rows.get('manifest')).toEqual(original)
  expect(rows.get(CUP_SCHEDULE_LOCK_ID)).not.toHaveProperty('token')
})

it.each(['proof lookup', 'outcome projection'])('rotates past repeated %s failures and freezes only after recovery', async stage => {
  await initializePartitionedCupSchedule(config, competitive, effectiveWindow, now)
  const time = effectiveWindow.startsAt + 10_000
  const { proofRef: first } = await finishRound('111', 100_000, time)
  const { proofRef: second } = await finishRound('222', 200_000, time)
  const { proofRef: third } = await finishRound('333', 300_000, time)
  // First entry discovers pre-upgrade attempts once. Recovery must not query standings until all proofs drain.
  expect(query).toHaveBeenCalledOnce()
  expect(query.mock.calls[0]?.[0].query).toContain('VALUE c.row.attempt.physicsVersion')
  query.mockClear()
  const evidence = [rows.get(first.jobId), rows.get(second.jobId)]
  const clock = () => effectiveWindow.endsAt
  await expect(finalizePartitionedCup(config, week, clock)).rejects.toMatchObject({ status: 409 })
  const failure = new Error(`Injected ${stage} failure`)
  let blocked = true
  if (stage === 'proof lookup') {
    const readStored = requireFixture(read.getMockImplementation())
    read.mockImplementation(async (id: string, ...args: unknown[]) => {
      if (blocked && (id === first.jobId || id === second.jobId)) throw failure
      return readStored(id, ...args)
    })
  } else {
    vi.mocked(registeredPlayerName).mockImplementation(async (_config, userId) => {
      if (blocked && (userId === first.userId || userId === second.userId)) throw failure
      return 'Test racer'
    })
  }

  await expect(recoverPartitionedCup(config, week, clock)).rejects.toMatchObject({ errors: [failure, failure] })
  expect(rows.get(third.jobId)?.resolution).toBeUndefined()
  await expect(recoverPartitionedCup(config, week, clock)).rejects.toMatchObject({ errors: [failure] })
  expect(rows.get(third.jobId)).toMatchObject({ resolution: { kind: 'projected' } })
  expect(rows.get(verifiedCupScoreAddress(third.userId, week).id)).toMatchObject({ timeMs: 300 })
  await expect(recoverPartitionedCup(config, week, clock)).rejects.toMatchObject({ errors: [failure, failure] })
  expect([rows.get(first.jobId), rows.get(second.jobId)]).toEqual(evidence)
  await expect(finalizePartitionedCup(config, week, clock)).rejects.toMatchObject({ status: 409 })
  expect(query).not.toHaveBeenCalled()

  blocked = false
  await expect(recoverPartitionedCup(config, week, clock)).resolves.toBe(2)
  await expect(finalizePartitionedCup(config, week, clock)).resolves.toEqual([100, 200, 300])
})

it('replans a stale recovery rotation without restoring a concurrently resolved writer', async () => {
  await initializePartitionedCupSchedule(config, competitive, effectiveWindow, now)
  const time = effectiveWindow.startsAt + 10_000
  const { proofRef: first } = await finishRound('111', 100_000, time)
  await finishRound('222', 200_000, time)
  await finishRound('333', 300_000, time)
  const clock = () => effectiveWindow.endsAt
  await expect(finalizePartitionedCup(config, week, clock)).rejects.toMatchObject({ status: 409 })
  const commitBatch = requireFixture(batch.getMockImplementation())
  batch.mockImplementationOnce(async (operations: Operation[], partition: string) => {
    await commitPartitionedCupOutcome(config, first)
    return commitBatch(operations, partition)
  })

  await expect(recoverPartitionedCup(config, week, clock)).resolves.toBe(2)
  await expect(finalizePartitionedCup(config, week, clock)).resolves.toEqual([100, 200, 300])
})

it('assigns a scheduled racer, swaps the entire published racer, and restores the default after the Cup starts', async () => {
  const { manifest } = await scheduledRewardFixture(monster)
  const racerReward = { id: 'comet', label: 'Comet', revision: 'a'.repeat(64), avatar: { car: 'green', rarity: 'Common' } }
  const command = { action: 'edit-racer-reward', week, revision: manifest.revision, confirmed: true, expectedRacer: null, racerReward }
  const updated = await editCupRacerReward(config, command, () => now)
  expect(updated).toMatchObject({ racerReward, revision: manifest.revision, snapshot: manifest.snapshot })
  expect(cupExtraReward(updated)).toEqual(monster)
  await expect(editCupRacerReward(config, command, () => now)).rejects.toMatchObject({ status: 409 })
  const active = () => effectiveWindow.startsAt
  await expect(editCupRacerReward(config, { ...command, expectedRacer: racerReward, racerReward: champion }, active))
    .resolves.toMatchObject({ racerReward: champion, revision: manifest.revision, snapshot: manifest.snapshot })
  const removed = await editCupRacerReward(config, { ...command, expectedRacer: champion, racerReward: null }, active)
  expect(removed.racerReward).toBeUndefined()
  expect(removed.racerAwardDistribution).toBe('pending')
  expect(cupExtraReward(removed)).toEqual(monster)
})

const champion = { id: 'champion', label: 'Champion', revision: 'a'.repeat(64), avatar: { car: 'green', rarity: 'Common' } } as const
const blueSanta = { id: 'racer-card:champion-legendary', revision: 'b'.repeat(64) }
const newChampion = { ...champion, revision: 'c'.repeat(64) }

async function legendaryReplacementFixture() {
  const manifest = await initializePartitionedCupSchedule(config, competitive, effectiveWindow, now, champion)
  vi.mocked(saveCupLegendaryArtwork).mockResolvedValue(newChampion)
  return { manifest, command: { action: 'replace-legendary-artwork', confirmed: true, week, revision: manifest.revision,
    expectedRacer: champion, artwork: blueSanta } }
}

const recentlyFinished = effectiveWindow.endsAt + 300_000
async function finishRewardCup() {
  const { proofRef } = await finishRound('222', 200_000, effectiveWindow.startsAt + 10_000)
  await commitPartitionedCupOutcome(config, proofRef)
  await finalizePartitionedCup(config, week, () => recentlyFinished)
  vi.mocked(activeCupWeek).mockResolvedValue(week + 7)
}

it.each([now, effectiveWindow.startsAt + 10_000, recentlyFinished])('updates Legendary art before distribution at %s without writing competition records', async time => {
  const { manifest, command } = await legendaryReplacementFixture()
  if (time === recentlyFinished) await finishRewardCup()
  const competitionRows = new Map([...rows].filter(([id]) => id !== 'manifest'))
  await expect(replaceCupLegendaryArtwork(config, command, () => time)).resolves.toMatchObject({
    revision: manifest.revision, snapshot: manifest.snapshot, racerReward: newChampion })
  expect(await readCupManifest(config, week)).toMatchObject({ racerReward: newChampion, racerAwardDistribution: 'pending' })
  expect(new Map([...rows].filter(([id]) => id !== 'manifest'))).toEqual(competitionRows)
  expect(releaseRacer).not.toHaveBeenCalled()
})

it('rejects stale, unconfirmed and older-than-previous artwork changes', async () => {
  const { command } = await legendaryReplacementFixture()
  await expect(replaceCupLegendaryArtwork(config, { ...command, confirmed: false }, () => now)).rejects.toMatchObject({ status: 400 })
  await expect(replaceCupLegendaryArtwork(config, { ...command, expectedRacer: newChampion }, () => now)).rejects.toMatchObject({ status: 409 })
  vi.mocked(activeCupWeek).mockResolvedValue(week + 14)
  await expect(replaceCupLegendaryArtwork(config, command, () => recentlyFinished)).rejects.toMatchObject({ status: 409 })
  expect(saveCupLegendaryArtwork).not.toHaveBeenCalled()
})

it('fails closed for previously distributed legacy selections without a per-Cup fence', async () => {
  const { command } = await legendaryReplacementFixture()
  await finishRewardCup()
  const row = requireFixture(rows.get('manifest'))
  delete row.racerAwardDistribution
  vi.mocked(hasReleasedRacer).mockResolvedValue(true)
  await expect(replaceCupLegendaryArtwork(config, command, () => recentlyFinished)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/distribution has started/) })
  expect(saveCupLegendaryArtwork).not.toHaveBeenCalled()
})

it('rejects a replacement when settlement claims the old racer during asset preparation', async () => {
  const { command } = await legendaryReplacementFixture()
  await finishRewardCup()
  vi.mocked(saveCupLegendaryArtwork).mockImplementationOnce(async () => {
    await expect(claimPartitionedPlacement(config, { userId: '222', week }, recentlyFinished)).resolves.toMatchObject({ racerReward: champion })
    return newChampion
  })
  await expect(replaceCupLegendaryArtwork(config, command, () => recentlyFinished)).rejects.toMatchObject({ status: 409 })
  expect(await readCupManifest(config, week)).toMatchObject({ racerReward: champion, racerAwardDistribution: 'started' })
})

it('retries settlement using the replacement when the artwork write wins the manifest CAS', async () => {
  const { command } = await legendaryReplacementFixture()
  await finishRewardCup()
  const commit = requireFixture(batch.getMockImplementation())
  batch.mockImplementationOnce(async (operations, partition) => {
    await replaceCupLegendaryArtwork(config, command, () => recentlyFinished)
    return commit(operations, partition)
  })
  await expect(claimPartitionedPlacement(config, { userId: '222', week }, recentlyFinished)).resolves.toMatchObject({ racerReward: newChampion })
  expect(await readCupManifest(config, week)).toMatchObject({ racerReward: newChampion, racerAwardDistribution: 'started' })
})

function assignChampion(revision: string) {
  return { action: 'edit-racer-reward', confirmed: true, week, revision, expectedRacer: null, racerReward: champion }
}

it('pins an explicitly selected published racer revision for a recently finished default Cup before distribution', async () => {
  const manifest = await initializePartitionedCupSchedule(config, competitive, effectiveWindow, now)
  await finishRewardCup()
  const competitionRows = new Map([...rows].filter(([id]) => id !== 'manifest'))
  const command = assignChampion(manifest.revision)
  vi.mocked(requirePublishedRacer).mockRejectedValueOnce(new Error('Racer reference is not published.'))
  await expect(editCupRacerReward(config, command, () => recentlyFinished)).rejects.toThrow('Racer reference is not published.')
  await expect(editCupRacerReward(config, command, () => recentlyFinished)).resolves.toMatchObject({
    revision: manifest.revision, snapshot: manifest.snapshot, racerReward: champion })
  expect(requirePublishedRacer).toHaveBeenCalledWith(champion)
  expect(new Map([...rows].filter(([id]) => id !== 'manifest'))).toEqual(competitionRows)
  expect(releaseRacer).not.toHaveBeenCalled()
})

it('locks the default racer from the first placement claim', async () => {
  const manifest = await initializePartitionedCupSchedule(config, competitive, effectiveWindow, now)
  await finishRewardCup()
  const placement = requireFixture(await claimPartitionedPlacement(config, { userId: '222', week }, recentlyFinished))
  expect(placement.racerReward).toBeUndefined()
  expect(await readCupManifest(config, week)).toMatchObject({ racerAwardDistribution: 'started' })
  await expect(editCupRacerReward(config, assignChampion(manifest.revision), () => recentlyFinished))
    .rejects.toMatchObject({ status: 409, message: expect.stringMatching(/distribution has started/) })
})

it('preserves a default placement claimed while an owner prepares a change', async () => {
  const manifest = await initializePartitionedCupSchedule(config, competitive, effectiveWindow, now)
  await finishRewardCup()
  vi.mocked(requirePublishedRacer).mockImplementationOnce(async () => {
    const placement = requireFixture(await claimPartitionedPlacement(config, { userId: '222', week }, recentlyFinished))
    expect(placement.racerReward).toBeUndefined()
    return { definition: { ...champion, cards: { Common: { car: 'green', rarity: 'Common' } } },
      revision: champion.revision, state: 'published', updatedAt: now }
  })
  await expect(editCupRacerReward(config, assignChampion(manifest.revision), () => recentlyFinished)).rejects.toMatchObject({ status: 409 })
  expect((await readCupManifest(config, week))?.racerReward).toBeUndefined()
})

it.each([true, false])('handles a pre-fence default Cup with or without frozen entrants (%s)', async hasEntrants => {
  const manifest = await initializePartitionedCupSchedule(config, competitive, effectiveWindow, now)
  if (hasEntrants) await finishRewardCup()
  else await finalizePartitionedCup(config, week, () => recentlyFinished)
  delete requireFixture(rows.get('manifest')).racerAwardDistribution
  const edit = editCupRacerReward(config, assignChampion(manifest.revision), () => recentlyFinished)
  if (hasEntrants) await expect(edit).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/may have started/) })
  else await expect(edit).resolves.toMatchObject({ racerReward: champion, racerAwardDistribution: 'pending' })
})

it('checks publication before replacing a scheduled prize and preserves the exact Studio revision in the manifest', async () => {
  const { command, manifest } = await scheduledRewardFixture(monster)
  const skinId = studioSkinId('green:forest', 'b'.repeat(64))
  const reward = { skinId, topRank: 2 }
  vi.mocked(checkPublishedPrize).mockRejectedValueOnce(new Error('Not published'))
  await expect(editScheduledCupReward(config, { ...command, reward }, () => now)).rejects.toThrow('Not published')
  expect(cupExtraReward(requireFixture(await readCupManifest(config, week)))).toEqual(monster)
  await editScheduledCupReward(config, { ...command, reward }, () => now)
  expect(checkPublishedPrize).toHaveBeenCalledWith(reward)
  await expect(readCupManifest(config, week)).resolves.toMatchObject({ revision: manifest.revision, rewardOverride: reward })
})


it('aggregates only settled live finishers and uses anonymous ranks when awarding championship points', async () => {
  await initializePartitionedCupSchedule(config, competitive, effectiveWindow, now)
  const startsAt = effectiveWindow.startsAt + 10_000
  for (const [userId, time] of [['111', 100_000], ['222', 200_000], ['333', 200_000]] as const) {
    const { proofRef } = await finishRound(userId, time, startsAt)
    await commitPartitionedCupOutcome(config, proofRef)
  }
  await finalizePartitionedCup(config, week, () => effectiveWindow.endsAt)
  const settledAt = effectiveWindow.endsAt + 300_000
  const pending = await readSeasonChampionship(config, '222', settledAt - 1)
  expect(pending).toMatchObject({ cups: [{ week, status: 'settling' }, ...[20822, 20829, 20836].map(id => ({ week: id, status: 'scheduled' }))],
    final: false, entries: [], mine: null })
  await withdrawPartitionedCup(config, { userId: '111', week })
  const identity = requireFixture(rows.get(verifiedCupScoreAddress('333', week).id))
  rows.set(identity.id, { ...identity, moderated: true })
  const settled = await readSeasonChampionship(config, '222', settledAt)
  expect(settled.cups[0]).toMatchObject({ status: 'settled', endsAt: effectiveWindow.endsAt })
  expect(settled.entries).toHaveLength(2)
  expect(settled.entries).toEqual(expect.arrayContaining([
    { mine: true, name: 'Test racer', total: 18, rank: 1, results: [{ week, place: 2, points: 18, counted: true }] },
    { mine: false, name: 'Hidden racer', total: 18, rank: 1, results: [{ week, place: 2, points: 18, counted: true }] },
  ]))
  expect(settled.mine).toMatchObject({ total: 18, rank: 1, mine: true })
  expect(settled.final).toBe(false)
  expect(JSON.stringify(settled)).not.toContain(identity.id)

  await expect(erasePartitionedCupStep(config, { userId: '222', week })).resolves.toBe(false)
  await expect(erasePartitionedCupStep(config, { userId: '222', week })).resolves.toBe(true)
  const erased = await readSeasonChampionship(config, '222', settledAt)
  expect(erased.mine).toBeNull()
  expect(erased.entries).toMatchObject([{ total: 18, name: 'Hidden racer' }])
})

it('aligns Winter Legends with the four full Cup windows beginning with Red Fury', () => {
  const windows = SEASON_CHAMPIONSHIP.weeks.map(naturalPartitionedWindow)
  expect(windows[0]).toEqual(effectiveWindow)
  expect(windows.map(window => window.startsAt)).toEqual([0, 1, 2, 3].map(offset => FORGE_PASS.startsAt + offset * 7 * 86_400_000))
  expect(windows.at(-1)?.endsAt).toBe(FORGE_PASS.endsAt)
})

it('returns only scheduled statuses before the championship opens', async () => {
  await initializePartitionedCupSchedule(config, competitive, effectiveWindow, now)
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 11, 21) - 1)
  read.mockClear()
  try {
    const response = await seasonChampionshipHandler(boardRequest('GET'), boardContext)
    expect(response.status).toBe(200)
    expect(response.jsonBody).toMatchObject({
      cups: [20815, 20822, 20829, 20836].map(week => ({ week, status: 'scheduled' })),
      entries: [], mine: null, final: false,
    })
    expect(read).not.toHaveBeenCalled()
  } finally { clock.mockRestore() }
})

it('bounds tied top results and returns the personal placement without exposing blocked identities', async () => {
  const manifest = await initializePartitionedCupSchedule(config, competitive, effectiveWindow, now)
  const creatorKey = digest('blocked creator')
  for (let n = 1000; n < 1026; n++) {
    const userId = String(n)
    const address = verifiedCupScoreAddress(userId, week)
    rows.set(address.id, { ...address, cupId, _etag: 'score', kind: 'casual-cup-best', userId, revision: manifest.revision,
      car: competitive.car, name: `Racer ${n}`, timeMs: 100, ...(n === 1000 ? { creatorKey } : {}) })
  }
  safety.blocked.mockResolvedValueOnce([{ key: creatorKey, name: 'Blocked racer' }])
  const closed = effectiveWindow.endsAt + 300_000
  await finalizePartitionedCup(config, week, () => closed)
  const result = await readSeasonChampionship(config, '1025', closed)
  expect(result.entries).toHaveLength(25)
  expect(result.entries[0]).toMatchObject({ rank: 1, total: 25, name: 'Hidden racer' })
  expect(result.entries.some(row => row.mine)).toBe(false)
  expect(result.mine).toMatchObject({ rank: 1, total: 25, name: 'Racer 1025' })
})

it('verifies Drift first, independent clocks and consecutive rounds before posting one five-round best', async () => {
  const drift = { kind: 'drift', driftPoints: 500, driftSeconds: 30 } as const
  const race = { kind: 'race', raceMicros: 1_000_000 } as const
  const rounds = [drift, { ...drift, driftSeconds: 40 }, race, race, drift]
  const trackIds = rounds.map((_, index) => `official-event-${digest(String(index))}`)
  vi.mocked(readRemoteCupCourse).mockImplementation(async (_config, id) => {
    const content = JSON.stringify({ id, origin: 'seeded', lighting: 'day', routeKind: 'circuit' })
    return { trackId: id, content, contentDigest: digest(content) }
  })
  const lineup: CupSnapshot = { ...competitive, scoring: LINEUP_CUP_SCORING, calibration: { rounds }, trackIds,
    roundSettings: rounds.map(() => ({ laps: 1, lighting: 'day', weather: 'clear' })) }
  const { revision } = await initializePartitionedCupSchedule(config, lineup, effectiveWindow, now)
  await expect(cupOfficialAttemptHandler(mixedReadRequest(revision, '1'), boardContext)).resolves.toMatchObject({ status: 426 })
  await expect(cupOfficialAttemptHandler(mixedReadRequest(revision, '2'), boardContext)).resolves.toMatchObject({ status: 200 })
  const ref = { week, userId: '222' }
  const start = effectiveWindow.startsAt + 10_000
  const address = verifiedCupScoreAddress(ref.userId, week)
  for (const [index, target] of rounds.entries()) {
    const points = target.kind === 'drift' ? target.driftPoints : undefined
    const { issued, proofRef } = await finishRound(ref.userId, 1_000_000, start + index * 5000, undefined, points === undefined ? undefined : { driftPoints: points })
    expect(issued.session?.setup.cup?.driftSeconds).toBe(target.kind === 'drift' ? target.driftSeconds : undefined)
    expect(rows.has(address.id)).toBe(false)
    await commitPartitionedCupOutcome(config, proofRef)
  }
  expect(rows.get(address.id)).toMatchObject({ scoring: LINEUP_CUP_SCORING, points: 2_500_000, timeMs: 9_500_001 })
  const completion = requireFixture([...rows.values()].find(row => row.kind === 'cup-completion-intent' && row.userId === ref.userId))
  expect(completion.driftRounds).toEqual([0, 1, 4].map(index => ({
    jobId: expect.any(String), course: `v3:${digest(requireFixture(trackIds[index])).slice(0, 16)}`,
    score: 500, reference: 500, occurredAt: expect.any(Number),
  })))
  const board = decodeCupLeaderboard((await cupLeaderboardHandler(boardRequest('GET'), boardContext)).jsonBody)
  expect(board).toMatchObject({ ranking: LINEUP_CUP_SCORING, personalRank: 1, personalBest: { mixedPoints: 2_500_000 } })
  const results = rounds.map(({ kind }) => kind === 'race' ? { kind, timeMicros: 1_000_000 } : { kind, score: 500 })
  await expect(readOfficialAttemptView(config, ref, start + 30_000, effectiveWindow.endsAt)).resolves.toMatchObject({
    status: 'complete', scoring: LINEUP_CUP_SCORING, mixedRoundResults: results,
  })
  await expect(finalizePartitionedCup(config, week, () => effectiveWindow.endsAt)).resolves.toEqual([9_500_001])
})

