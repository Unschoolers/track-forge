import { beforeEach, expect, it, vi } from 'vitest'
import { weeklyCup, WEEKLY_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { digest } from '../../src/tracks/trackBackup.js'
import { cupSnapshotRevision, historicalCupManifest } from '../../src/cups/historicalCupManifest.js'
import { createCupAttempt, cupRoundAuthorization } from '../../src/cups/cupAttempt.js'
import { stageCupProofAdmission, readCupProofAdmission } from '../../src/cups/cupProofAdmissionStore.js'
import { admitStagedCupProof, releaseResolvedCupProof, requireAdmittedCupProof } from '../../src/cups/cupProofGate.js'
import { finalizeVerifiedCup } from '../../src/cups/cupFinalization.js'
import { readCupLifecycle } from '../../src/cups/cupLifecycleStore.js'
import { readCupManifest, lockCupForResult } from '../../src/cups/weeklyCupManifestStore.js'
import type { RaceProofSession } from '../../src/verification/replayVerification.js'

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
const rows = new Map<string, Row & { _etag: string }>()
const address = (container: string, partition: string, id: string) => `${container}:${partition}:${id}`
let version = 0
let loseAdmission = false
let loseStage = false
const standings = vi.fn(async () => ({ resources: [100, 200] }))
function save(container: string, row: Row) {
  rows.set(address(container, row.userId, row.id), structuredClone({ ...row, _etag: String(++version) }))
}
beforeEach(() => {
  rows.clear()
  version = 0
  loseAdmission = false
  loseStage = false
  vi.resetAllMocks()
  standings.mockResolvedValue({ resources: [100, 200] })
  vi.mocked(readCupManifest).mockResolvedValue(manifest)
  vi.mocked(lockCupForResult).mockResolvedValue(undefined)
  vi.mocked(cosmosContainer).mockImplementation((_config, name) => ({
    items: {
      create: async (row: Row) => {
        if (rows.has(address(name, row.userId, row.id))) throw { code: 409 }
        save(name, row)
        if (name === 'players' && loseStage || name === 'inbox' && loseAdmission) {
          loseStage = false; loseAdmission = false
          throw new Error('Lost acknowledgement')
        }
      },
      query: () => ({ fetchAll: standings }),
    },
    item: (id: string, partition: string) => ({
      read: async () => {
        const row = rows.get(address(name, partition, id))
        return row ? { resource: structuredClone(row), statusCode: 200 } : { statusCode: 404 }
      },
      replace: async (row: Row, options: { accessCondition: { condition: string } }) => {
        if (rows.get(address(name, partition, id))?._etag !== options.accessCondition.condition) throw { code: 412 }
        save(name, row)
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
