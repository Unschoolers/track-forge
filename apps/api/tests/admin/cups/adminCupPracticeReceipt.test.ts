import { beforeEach, expect, it, vi } from 'vitest'
import { cupDraftRevision, type CupDraft } from '../../../src/admin/cups/adminCupDrafts.js'
import { snapshotFromDraft } from '../../../src/admin/cups/adminCupPublicationPreview.js'
import { cupSnapshotRevision } from '../../../src/cups/historicalCupManifest.js'
import { cupCourseRaceRevision } from '../../../../../src/domain/race/remoteCupCourse.js'
import { cosmosContainer } from '../../../src/infrastructure/cloudCosmos.js'
import { prepareDraftCupCourses } from '../../../src/cups/weeklyCupCourseStore.js'
import { recordCupPracticeReceipt, readCupPracticeReceipt } from '../../../src/admin/cups/adminCupPracticeReceipt.js'
import { digest } from '../../../src/tracks/trackBackup.js'
import type { ApiConfig } from '../../../src/infrastructure/config.js'

vi.mock('../../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../../src/cups/weeklyCupCourseStore.js', () => ({ prepareDraftCupCourses: vi.fn() }))
const config = {} as ApiConfig
const tracks = ['one', 'two', 'three'].map(content => ({ content, name: content, revision: digest(content) }))
const definition: CupDraft['definition'] = { kind: 'special', date: '2027-01-04', car: 'green', title: 'Practice Cup',
  id: 'practice', trackIds: [`official-event-${digest('one')}`, `official-event-${digest('two')}`, `official-event-${digest('three')}`] }
const draft: CupDraft = { id: cupDraftRevision(definition, tracks), userId: 'admin-cup-drafts-v1', kind: 'admin-cup-draft',
  state: 'draft', definition, tracks, createdAt: 0, ttl: -1 }
const courses = definition.trackIds.map(trackId => ({ trackId, content: trackId, contentDigest: digest(trackId) }))
const revision = cupSnapshotRevision(snapshotFromDraft(draft))
const rounds = courses.map(({ trackId }) => ({ trackId, revision: cupCourseRaceRevision(trackId),
  replay: { car: 'green', laps: 1, time: 20, frames: [{ t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
    { t: 20, x: 1, y: 1, angle: 0, z: 0, structureRunId: null }] } }))
const body = { revision, courseDigests: courses.map(course => course.contentDigest), rounds }
const rows = new Map<string, unknown>()
const create = vi.fn(async (row: { id: string; userId: string }) => {
  expect(row.userId).toBe('admin-cup-practice-v1')
  if (rows.has(row.id)) throw Object.assign(new Error('Conflict'), { code: 409 })
  rows.set(row.id, structuredClone(row))
})
beforeEach(() => {
  rows.clear()
  vi.clearAllMocks()
  vi.mocked(prepareDraftCupCourses).mockResolvedValue(courses)
  vi.mocked(cosmosContainer).mockReturnValue({ items: { create }, item: (id: string, partition: string) => ({
    read: async () => {
      expect(partition).toBe('admin-cup-practice-v1')
      if (!rows.has(id)) throw Object.assign(new Error('Not found'), { code: 404 })
      return { resource: rows.get(id) }
    },
  }) } as unknown as ReturnType<typeof cosmosContainer>)
})

it('records all three exact practice rounds privately and returns the original receipt on retry', async () => {
  expect(await readCupPracticeReceipt(config, draft)).toBeNull()
  const first = await recordCupPracticeReceipt(config, draft, body, 100)
  expect(first).toMatchObject({ draftId: draft.id, revision, recordedAt: 100, roundTimesMs: [20000, 20000, 20000] })
  expect(first).not.toHaveProperty('userId')
  expect(first).not.toHaveProperty('rounds')
  expect(await recordCupPracticeReceipt(config, draft, body, 200)).toEqual(first)
  expect(await readCupPracticeReceipt(config, draft)).toEqual(first)
  expect(rows.size).toBe(1)
})

it('rejects stale configuration, mismatched course bytes and incomplete or wrong-revision rounds before writing', async () => {
  for (const patch of [{ revision: 'a'.repeat(64) }, { courseDigests: [...body.courseDigests].reverse() },
    { rounds: rounds.slice(1) }, { rounds: rounds.map(round => ({ ...round, revision: 0 })) },
    { rounds: [...rounds].reverse() }]) {
    await expect(recordCupPracticeReceipt(config, draft, { ...body, ...patch }, 100)).rejects.toThrow()
  }
  expect(create).not.toHaveBeenCalled()
})

it('does not reuse completion evidence if the frozen course projection changes', async () => {
  await recordCupPracticeReceipt(config, draft, body, 100)
  vi.mocked(prepareDraftCupCourses).mockResolvedValue(courses.map(course => ({ ...course, contentDigest: digest(`${course.content}changed`) })))
  expect(await readCupPracticeReceipt(config, draft)).toBeNull()
  await expect(recordCupPracticeReceipt(config, draft, body, 200)).rejects.toMatchObject({ status: 409 })
})

it('treats the Cosmos SDK empty 404 as an absent receipt but rejects malformed success', async () => {
  const read = vi.fn().mockResolvedValueOnce({ statusCode: 404, resource: undefined })
    .mockResolvedValueOnce({ statusCode: 200, resource: undefined })
  vi.mocked(cosmosContainer).mockReturnValue({ item: () => ({ read }) } as unknown as ReturnType<typeof cosmosContainer>)
  expect(await readCupPracticeReceipt(config, draft)).toBeNull()
  await expect(readCupPracticeReceipt(config, draft)).rejects.toThrow('Invalid stored Cup practice receipt.')
})
