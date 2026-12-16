import { beforeEach, expect, it, vi } from 'vitest'
import { weeklyCup } from '../../../../../src/domain/race/cupLeaderboard.js'
import { cupDraftRevision, type CupDraft } from '../../../src/admin/cups/adminCupDrafts.js'
import { snapshotFromDraft } from '../../../src/admin/cups/adminCupPublicationPreview.js'
import { cupSnapshotRevision, historicalCupManifest } from '../../../src/cups/historicalCupManifest.js'
import { readDraftCertification } from '../../../src/admin/cups/adminCupCertification.js'
import { readRemoteCupCourse, storeDraftCupCourses } from '../../../src/cups/weeklyCupCourseStore.js'
import { createFutureCupManifest, readCupManifest, replaceOpenCupManifest } from '../../../src/cups/weeklyCupManifestStore.js'
import { publishCupDraft, cancelScheduledCup } from '../../../src/admin/cups/adminCupPublication.js'
import type { ApiConfig } from '../../../src/infrastructure/config.js'
import { digest } from '../../../src/tracks/trackBackup.js'

vi.mock('../../../src/admin/cups/adminCupCertification.js', () => ({ readDraftCertification: vi.fn() }))
vi.mock('../../../src/cups/weeklyCupCourseStore.js', () => ({ readRemoteCupCourse: vi.fn(), storeDraftCupCourses: vi.fn() }))
vi.mock('../../../src/cups/weeklyCupManifestStore.js', () => ({ createFutureCupManifest: vi.fn(), readCupManifest: vi.fn(), replaceOpenCupManifest: vi.fn() }))

const config = {} as ApiConfig
const tracks = ['one', 'two', 'three'].map(content => ({ content, name: content, revision: digest(content) }))
const definition: CupDraft['definition'] = { kind: 'special', date: '2027-01-04', car: 'green', title: 'Winter Cup',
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
