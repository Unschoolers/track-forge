import { studioSkinId } from '../../../../../src/domain/progression/vehicleSkinId.js'
import { checkPublishedPrize } from '../../../src/cups/publishedSkin.js'
import { beforeEach, expect, it, vi } from 'vitest'
import { weeklyCup } from '../../../../../src/domain/race/cupLeaderboard.js'
import { cupDraftRevision, type CupDraft } from '../../../src/admin/cups/adminCupDrafts.js'
import { snapshotFromDraft } from '../../../src/admin/cups/adminCupPublicationPreview.js'
import { cupSnapshotRevision, historicalCupManifest } from '../../../src/cups/historicalCupManifest.js'
import { readDraftCertification } from '../../../src/admin/cups/adminCupCertification.js'
import { readRemoteCupCourse, storeDraftCupCourses } from '../../../src/cups/weeklyCupCourseStore.js'
import { createFutureCupManifest, readCupManifest, replaceOpenCupManifest } from '../../../src/cups/weeklyCupManifestStore.js'
import { publishCertifiedPartitionedDraft, publishCupDraft, cancelScheduledCup } from '../../../src/admin/cups/adminCupPublication.js'
import type { ApiConfig } from '../../../src/infrastructure/config.js'
import { digest } from '../../../src/tracks/trackBackup.js'
import { VERIFIED_CUP_SCORING } from '../../../../../src/domain/race/weeklyCupConfiguration.js'
import { LINEUP_CUP_SCORING, MIXED_CUP_SCORING } from '../../../../../src/domain/race/mixedCup.js'
import { requireNaturalPublicationWindow } from '../../../src/cups/cupPartitionCalendar.js'
import { initializePartitionedCupSchedule } from '../../../src/cups/cupPartitionSchedule.js'
import { checkDedicatedCupStorage } from '../../../src/cups/cupStorageReadiness.js'
import { withCupScheduleLock } from '../../../src/cups/cupScheduleLock.js'
import { requireCupDriftConditionsRelease, requireCupLineupRelease, requireCupMixedRelease, requireCupVerifiedRelease } from '../../../src/cups/cupPublicationRelease.js'

vi.mock('../../../src/cups/publishedSkin.js', () => ({ checkPublishedPrize: vi.fn() }))
vi.mock('../../../src/cups/cupStorageReadiness.js', () => ({ checkDedicatedCupStorage: vi.fn() }))
vi.mock('../../../src/cups/cupScheduleLock.js', () => ({ withCupScheduleLock: vi.fn() }))
vi.mock('../../../src/cups/cupPartitionCalendar.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/cups/cupPartitionCalendar.js')>(),
  requireNaturalPublicationWindow: vi.fn(),
}))
vi.mock('../../../src/cups/cupPartitionSchedule.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/cups/cupPartitionSchedule.js')>(),
  initializePartitionedCupSchedule: vi.fn(),
}))
vi.mock('../../../src/cups/cupPublicationRelease.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/cups/cupPublicationRelease.js')>(),
  requireCupDriftConditionsRelease: vi.fn(),
  requireCupLineupRelease: vi.fn(),
  requireCupMixedRelease: vi.fn(),
  requireCupVerifiedRelease: vi.fn(),
}))
vi.mock('../../../src/admin/cups/adminCupCertification.js', () => ({ readDraftCertification: vi.fn() }))
vi.mock('../../../src/cups/weeklyCupCourseStore.js', () => ({ readRemoteCupCourse: vi.fn(), storeDraftCupCourses: vi.fn() }))
vi.mock('../../../src/cups/weeklyCupManifestStore.js', () => ({ createFutureCupManifest: vi.fn(), readCupManifest: vi.fn(), replaceOpenCupManifest: vi.fn() }))

const config = {} as ApiConfig
const tracks = ['one', 'two', 'three'].map(content => ({ content, name: content, revision: digest(content) }))
const definition: CupDraft['definition'] = { kind: 'special', date: '2026-12-14', car: 'green', title: 'Winter Cup',
  id: 'winter', trackIds: [`official-event-${digest('one')}`, `official-event-${digest('two')}`, `official-event-${digest('three')}`] }
const draft: CupDraft = { id: cupDraftRevision(definition, tracks), userId: 'admin-cup-drafts-v1',
  kind: 'admin-cup-draft', state: 'draft', definition, tracks, createdAt: 0, ttl: -1 }
const snapshot = snapshotFromDraft(draft)
const revision = cupSnapshotRevision(snapshot)
const before = snapshot.startsAt - 86400000
const active = snapshot.startsAt + 1000
const body = { confirmed: draft.id, revision, expectedRevision: null }
const certification = { physicsVersion: digest('physics'), complete: true, courseDigests: definition.trackIds.map(digest),
  rounds: definition.trackIds.map(() => ({ timeMicros: 20_000_000, verificationMs: 100, ticks: 1200, proofBytes: 100 })) }
const previous = { ...historicalCupManifest(snapshot.week), admission: 'open' as const, _etag: '1' }
const selected = { ...previous, snapshot, revision }

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(withCupScheduleLock).mockImplementation(async (_config, _operation, work) => work(() => {}, { setTail: vi.fn() }))
  vi.mocked(readCupManifest).mockResolvedValue(undefined)
  vi.mocked(readDraftCertification).mockResolvedValue(certification)
  vi.mocked(readRemoteCupCourse).mockImplementation(async (_config, trackId) => ({
    trackId, content: trackId, contentDigest: digest(trackId),
  }))
  vi.mocked(createFutureCupManifest).mockResolvedValue(selected)
  vi.mocked(replaceOpenCupManifest).mockResolvedValue(selected)
})

it('commits a future manifest only after exact practice and all immutable course writes', async () => {
  expect(await publishCupDraft(config, draft, body, () => before)).toEqual(selected)
  expect(storeDraftCupCourses).toHaveBeenCalledWith(config, draft)
  expect(readRemoteCupCourse).toHaveBeenCalledTimes(3)
  expect(createFutureCupManifest).toHaveBeenCalledWith(config, snapshot, before)
  const commit = vi.mocked(createFutureCupManifest).mock.invocationCallOrder[0] ?? 0
  expect(Math.max(...vi.mocked(readRemoteCupCourse).mock.invocationCallOrder)).toBeLessThan(commit)
})

it('rejects missing practice and mismatched confirmations before any writes', async () => {
  await expect(publishCupDraft(config, draft, { ...body, confirmed: 'wrong' }, () => before)).rejects.toMatchObject({ status: 409 })
  vi.mocked(readDraftCertification).mockResolvedValueOnce({ ...certification, complete: false, rounds: [null, ...certification.rounds.slice(1)] })
  await expect(publishCupDraft(config, draft, body, () => before)).rejects.toMatchObject({ status: 409 })
  expect(storeDraftCupCourses).not.toHaveBeenCalled()
  expect(createFutureCupManifest).not.toHaveBeenCalled()
})

it('rejects stale certification digests with a conflict and never activates the manifest', async () => {
  vi.mocked(readDraftCertification).mockResolvedValueOnce({ ...certification,
    courseDigests: [digest('stale course'), ...certification.courseDigests.slice(1)] })
  await expect(publishCupDraft(config, draft, body, () => before)).rejects.toMatchObject({
    status: 409, message: 'Stored Cup course differs from certified content. Refresh certification.',
  })
  expect(createFutureCupManifest).not.toHaveBeenCalled()
})

it('fails closed if a course disappears after its publication write', async () => {
  vi.mocked(readRemoteCupCourse).mockResolvedValueOnce(undefined)
  await expect(publishCupDraft(config, draft, body, () => before)).rejects.toThrow('Stored Cup course missing')
  expect(createFutureCupManifest).not.toHaveBeenCalled()
})

it('rechecks target after course preparation and rejects rollover or a concurrent change', async () => {
  const clock = vi.fn().mockReturnValueOnce(before).mockReturnValue(active)
  await expect(publishCupDraft(config, draft, body, clock)).rejects.toMatchObject({ status: 409 })
  vi.mocked(readCupManifest).mockResolvedValueOnce(undefined).mockResolvedValueOnce(previous)
  await expect(publishCupDraft(config, draft, body, () => before)).rejects.toMatchObject({ status: 409 })
  expect(createFutureCupManifest).not.toHaveBeenCalled()
})

it('only replaces an existing unlocked active manifest with the confirmed target revision', async () => {
  await expect(publishCupDraft(config, draft, body, () => active)).rejects.toMatchObject({ status: 409 })
  vi.mocked(readCupManifest).mockResolvedValue({ ...previous, admission: 'locked' })
  const replacement = { ...body, expectedRevision: previous.revision }
  await expect(publishCupDraft(config, draft, replacement, () => active)).rejects.toMatchObject({ status: 409 })
  vi.mocked(readCupManifest).mockResolvedValue(previous)
  await publishCupDraft(config, draft, replacement, () => active)
  expect(replaceOpenCupManifest).toHaveBeenCalledWith(config, previous.revision, snapshot, active)
})

it('cancels a future override by conditionally restoring the bundled week without deleting its revision', async () => {
  vi.mocked(readCupManifest).mockResolvedValue(selected)
  const cancel = { week: snapshot.week, revision, confirmed: revision }
  await expect(cancelScheduledCup(config, cancel, () => active)).rejects.toMatchObject({ status: 409 })
  await expect(cancelScheduledCup(config, { ...cancel, confirmed: 'wrong' }, () => before)).rejects.toMatchObject({ status: 400 })
  expect(replaceOpenCupManifest).not.toHaveBeenCalled()
  await cancelScheduledCup(config, cancel, () => before)
  expect(replaceOpenCupManifest).toHaveBeenCalledWith(config, revision, weeklyCup(snapshot.week), before)
})

function verifiedDraft() {
  const definition: CupDraft['definition'] = { ...draft.definition, date: '2026-12-28', scoring: VERIFIED_CUP_SCORING,
    roundSettings: tracks.map(() => ({ laps: 1, lighting: 'day', weather: 'clear' })) }
  const verified = { ...draft, definition, id: cupDraftRevision(definition, tracks) }
  const snapshot = snapshotFromDraft(verified)
  const command = { confirmed: verified.id, revision: cupSnapshotRevision(snapshot), expectedRevision: null }
  const window = { startsAt: Date.parse('2026-12-21T00:00:00Z'), endsAt: Date.parse('2026-12-28T00:00:00Z') }
  vi.mocked(requireNaturalPublicationWindow).mockResolvedValue(window)
  return { verified, snapshot, command, window }
}

it('prepares a certified dedicated selection only after exact confirmation, release and immutable course verification', async () => {
  const { verified, snapshot, command, window } = verifiedDraft()
  const time = Date.parse('2026-12-17T16:00:00Z')
  const result = { ...historicalCupManifest(snapshot.week), snapshot, revision: command.revision, admission: 'open' as const }
  vi.mocked(initializePartitionedCupSchedule).mockResolvedValue(result)
  await expect(publishCertifiedPartitionedDraft(config, verified, command, () => time)).resolves.toEqual(result)
  expect(requireCupVerifiedRelease).toHaveBeenCalledWith(command)
  expect(requireNaturalPublicationWindow).toHaveBeenCalledTimes(2)
  expect(initializePartitionedCupSchedule).toHaveBeenCalledExactlyOnceWith(config, snapshot, window, time)
  const commit = vi.mocked(initializePartitionedCupSchedule).mock.invocationCallOrder[0] ?? 0
  expect(Math.max(...vi.mocked(readRemoteCupCourse).mock.invocationCallOrder)).toBeLessThan(commit)
  expect(createFutureCupManifest).not.toHaveBeenCalled()
  vi.mocked(checkDedicatedCupStorage).mockResolvedValueOnce(false)
  await expect(publishCupDraft(config, verified, command, () => time)).rejects.toMatchObject({ status: 409 })
  expect(initializePartitionedCupSchedule).toHaveBeenCalledTimes(1)
  vi.mocked(checkDedicatedCupStorage).mockResolvedValueOnce(true)
  await expect(publishCupDraft(config, verified, command, () => time)).resolves.toEqual(result)
  expect(initializePartitionedCupSchedule).toHaveBeenCalledTimes(2)
})

it('does not select a new Cup if certification, the effective schedule or immutable course content changes', async () => {
  const { verified, command } = verifiedDraft()
  const time = Date.parse('2026-12-17T16:00:00Z')
  await expect(publishCertifiedPartitionedDraft(config, verified, { ...command, revision: digest('wrong') }, () => time)).rejects.toMatchObject({ status: 409 })
  expect(storeDraftCupCourses).not.toHaveBeenCalled()
  vi.mocked(readDraftCertification).mockResolvedValueOnce({ ...certification, complete: false })
  await expect(publishCertifiedPartitionedDraft(config, verified, command, () => time)).rejects.toMatchObject({ status: 409 })
  vi.mocked(readRemoteCupCourse).mockResolvedValueOnce({ trackId: definition.trackIds[0] ?? '', content: '{}', contentDigest: digest('wrong') })
  await expect(publishCertifiedPartitionedDraft(config, verified, command, () => time)).rejects.toMatchObject({ status: 409 })
  vi.mocked(requireNaturalPublicationWindow).mockResolvedValueOnce({ startsAt: time + 86400000, endsAt: time + 8 * 86400000 })
    .mockRejectedValueOnce(new Error('Calendar changed'))
  await expect(publishCertifiedPartitionedDraft(config, verified, command, () => time)).rejects.toThrow('Calendar changed')
  expect(initializePartitionedCupSchedule).not.toHaveBeenCalled()
})

it('requires the mixed release and rechecks calibration evidence under the schedule lock', async () => {
  const { verified, window } = verifiedDraft()
  const tracks = verified.tracks.slice(0, 2)
  const definition: CupDraft['definition'] = { ...verified.definition, trackIds: verified.definition.trackIds.slice(0, 2),
    roundSettings: verified.definition.roundSettings?.slice(0, 2), scoring: MIXED_CUP_SCORING,
    calibration: { raceMicros: 20_000_000, driftPoints: 450, driftSeconds: 40 } }
  const mixed = { ...verified, tracks, definition, id: cupDraftRevision(definition, tracks) }
  const snapshot = snapshotFromDraft(mixed)
  const command = { confirmed: mixed.id, revision: cupSnapshotRevision(snapshot), expectedRevision: null }
  const clock = () => window.startsAt - 86_400_000

  vi.mocked(requireCupMixedRelease).mockImplementationOnce(() => { throw new Error('Mixed release unavailable') })
  await expect(publishCertifiedPartitionedDraft(config, mixed, command, clock)).rejects.toThrow('Mixed release unavailable')
  expect(storeDraftCupCourses).not.toHaveBeenCalled()

  vi.mocked(readDraftCertification).mockResolvedValueOnce(certification)
    .mockResolvedValueOnce({ ...certification, complete: false })
  await expect(publishCertifiedPartitionedDraft(config, mixed, command, clock)).rejects.toMatchObject({ status: 409 })
  expect(withCupScheduleLock).toHaveBeenCalledOnce()
  expect(requireCupMixedRelease).toHaveBeenCalledTimes(3)
  expect(requireCupVerifiedRelease).not.toHaveBeenCalled()
  expect(initializePartitionedCupSchedule).not.toHaveBeenCalled()
})

it('requires promoted Drift conditions at admission and again under the schedule lock', async () => {
  const { verified, window } = verifiedDraft()
  const tracks = verified.tracks.slice(0, 1)
  const definition: CupDraft['definition'] = { ...verified.definition, trackIds: verified.definition.trackIds.slice(0, 1),
    roundSettings: [{ laps: 1, lighting: 'night', weather: 'snowstorm' }], scoring: LINEUP_CUP_SCORING,
    calibration: { rounds: [{ kind: 'drift', driftPoints: 450, driftSeconds: 40 }] } }
  const lineup = { ...verified, tracks, definition, id: cupDraftRevision(definition, tracks) }
  const snapshot = snapshotFromDraft(lineup)
  const command = { confirmed: lineup.id, revision: cupSnapshotRevision(snapshot), expectedRevision: null }
  const clock = () => window.startsAt - 86_400_000
  vi.mocked(requireCupDriftConditionsRelease).mockImplementationOnce(() => { throw new Error('Drift conditions release unavailable') })
  await expect(publishCertifiedPartitionedDraft(config, lineup, command, clock)).rejects.toThrow('Drift conditions release unavailable')
  expect(storeDraftCupCourses).not.toHaveBeenCalled()
  vi.mocked(requireCupDriftConditionsRelease).mockImplementationOnce(() => {}).mockImplementationOnce(() => { throw new Error('Release changed') })
  await expect(publishCertifiedPartitionedDraft(config, lineup, command, clock)).rejects.toThrow('Release changed')
  expect(requireCupDriftConditionsRelease).toHaveBeenCalledTimes(3)
  expect(requireCupLineupRelease).not.toHaveBeenCalled()
  expect(initializePartitionedCupSchedule).not.toHaveBeenCalled()
})

it('does not create a selection if the scheduling lock is already held', async () => {
  const { verified, command } = verifiedDraft()
  vi.mocked(withCupScheduleLock).mockRejectedValueOnce(new Error('Scheduling busy'))
  await expect(publishCertifiedPartitionedDraft(config, verified, command, () => before)).rejects.toThrow('Scheduling busy')
  expect(initializePartitionedCupSchedule).not.toHaveBeenCalled()
})

it('rechecks a frozen uploaded skin before publication writes any courses', async () => {
  const { verified } = verifiedDraft()
  const extraReward = { skinId: studioSkinId('green:forest', 'b'.repeat(64)), topRank: 3 }
  const definition = { ...verified.definition, extraReward }
  const selected = { ...verified, definition, id: cupDraftRevision(definition, tracks) }
  const command = { confirmed: selected.id, revision: cupSnapshotRevision(snapshotFromDraft(selected)), expectedRevision: null }
  vi.mocked(checkPublishedPrize).mockRejectedValueOnce(new Error('Not published'))
  await expect(publishCertifiedPartitionedDraft(config, selected, command, () => before)).rejects.toThrow('Not published')
  expect(checkPublishedPrize).toHaveBeenCalledWith(extraReward)
  expect(storeDraftCupCourses).not.toHaveBeenCalled()
  expect(initializePartitionedCupSchedule).not.toHaveBeenCalled()
})
