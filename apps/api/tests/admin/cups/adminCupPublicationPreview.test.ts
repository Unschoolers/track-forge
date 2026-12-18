import { beforeEach, expect, it, vi } from 'vitest'
import { cupDraftRevision, type CupDraft } from '../../../src/admin/cups/adminCupDrafts.js'
import { snapshotFromDraft, previewCupPublication, privatePracticeCourse } from '../../../src/admin/cups/adminCupPublicationPreview.js'
import type { ApiConfig } from '../../../src/infrastructure/config.js'
import { cupSnapshotRevision, historicalCupManifest } from '../../../src/cups/historicalCupManifest.js'
import { readCupManifest } from '../../../src/cups/weeklyCupManifestStore.js'
import { prepareDraftCupCourses } from '../../../src/cups/weeklyCupCourseStore.js'
import { digest } from '../../../src/tracks/trackBackup.js'
import { VERIFIED_CUP_SCORING } from '../../../../../src/domain/race/weeklyCupConfiguration.js'

vi.mock('../../../src/cups/weeklyCupManifestStore.js', () => ({ readCupManifest: vi.fn() }))
vi.mock('../../../src/cups/weeklyCupCourseStore.js', () => ({ prepareDraftCupCourses: vi.fn() }))
const config = {} as ApiConfig
const tracks = ['one', 'two', 'three'].map(content => ({ content, name: content, revision: digest(content) }))
const definition: CupDraft['definition'] = { kind: 'special', date: '2026-12-14', car: 'green', title: 'Winter Cup',
  id: 'winter', trackIds: [`official-event-${digest('one')}`, `official-event-${digest('two')}`, `official-event-${digest('three')}`] }
const draft: CupDraft = { id: cupDraftRevision(definition, tracks), userId: 'admin-cup-drafts-v1', kind: 'admin-cup-draft',
  state: 'draft', definition, tracks, createdAt: 0, ttl: -1 }
const snapshot = snapshotFromDraft(draft)
const courses = definition.trackIds.map(trackId => ({ trackId, content: '{}', contentDigest: digest('{}') }))
const revision = cupSnapshotRevision(snapshot)
beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(readCupManifest).mockResolvedValue(undefined)
  vi.mocked(prepareDraftCupCourses).mockResolvedValue(courses)
})

it('previews a future event without exposing private exports or implying practice completion', async () => {
  const result = await previewCupPublication(config, draft, snapshot.startsAt - 300_001)
  expect(result).toMatchObject({ draftId: draft.id, configuration: { revision, snapshot }, target: { status: 'future' },
    practiceRequired: true, publicationAvailable: false })
  expect(result.rounds).toEqual(courses.map(({ trackId, contentDigest }) => ({ trackId, contentDigest })))
})

it('never suggests replacing active legacy, locked or completed Cups', async () => {
  expect((await previewCupPublication(config, draft, snapshot.startsAt)).target.status).toBe('legacy-active')
  const row = { ...historicalCupManifest(snapshot.week), _etag: '1' }
  vi.mocked(readCupManifest).mockResolvedValue({ ...row, admission: 'locked' })
  expect((await previewCupPublication(config, draft, snapshot.startsAt)).target.status).toBe('locked')
  vi.mocked(readCupManifest).mockResolvedValue({ ...row, admission: 'open' })
  expect((await previewCupPublication(config, draft, snapshot.startsAt)).target).toEqual({ status: 'replaceable', expectedRevision: row.revision })
  expect((await previewCupPublication(config, draft, snapshot.endsAt)).target.status).toBe('completed')
})

it('rejects changed private bytes and stale practice revisions before course preparation', async () => {
  await expect(previewCupPublication(config, { ...draft, definition: { ...definition, title: 'Changed' } }, snapshot.startsAt)).rejects.toMatchObject({ status: 409 })
  await expect(privatePracticeCourse(draft, 'wrong', 0)).rejects.toMatchObject({ status: 409 })
  await expect(privatePracticeCourse(draft, revision, 3)).rejects.toMatchObject({ status: 400 })
  expect(prepareDraftCupCourses).not.toHaveBeenCalled()
  expect(await privatePracticeCourse(draft, revision, 1)).toEqual(courses[1])
})

it('blocks replacing a verified manifest and publishing verified scoring into an active legacy manifest', async () => {
  const verifiedDefinition = { ...definition, scoring: VERIFIED_CUP_SCORING }
  const verifiedDraft = { ...draft, definition: verifiedDefinition, id: cupDraftRevision(verifiedDefinition, tracks) }
  const verifiedSnapshot = snapshotFromDraft(verifiedDraft)
  const row = { ...historicalCupManifest(snapshot.week), admission: 'open' as const, _etag: '1' }
  vi.mocked(readCupManifest).mockResolvedValue({ ...row, snapshot: verifiedSnapshot, revision: cupSnapshotRevision(verifiedSnapshot) })
  expect((await previewCupPublication(config, draft, snapshot.startsAt - 86400000)).target.status).toBe('locked')
  vi.mocked(readCupManifest).mockResolvedValue(row)
  expect((await previewCupPublication(config, verifiedDraft, snapshot.startsAt)).target.status).toBe('locked')
  expect((await previewCupPublication(config, verifiedDraft, snapshot.startsAt - 86400000)).target.status).toBe('replaceable')
})

it('includes the exact frozen custom racer in the publication preview', async () => {
  const racerReward = { id: 'nova', revision: 'd'.repeat(64), label: 'Nova', avatar: { car: 'blue' as const, rarity: 'Common' as const } }
  const nextDefinition = { ...definition, racerReward }
  const next = { ...draft, definition: nextDefinition, id: cupDraftRevision(nextDefinition, tracks) }
  expect((await previewCupPublication(config, next, snapshot.startsAt - 300_001)).racerReward).toEqual(racerReward)
})
