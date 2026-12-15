import { beforeEach, expect, it, vi } from 'vitest'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import type { CupDraft } from '../../src/admin/cups/adminCupDrafts.js'
import { digest } from '../../src/tracks/trackBackup.js'
import { readRemoteCupCourse, storeDraftCupCourses } from '../../src/cups/weeklyCupCourseStore.js'
import type { prepareCupCourse } from '../../src/tracks/publicationValidation.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
const config = {} as ApiConfig
const tracks = ['one', 'two', 'three'].map(content => ({ content, revision: digest(content), name: content }))
const draft: CupDraft = { id: 'draft', userId: 'admin-cup-drafts-v1', kind: 'admin-cup-draft', state: 'draft',
  definition: { date: '2027-01-11', id: 'test', kind: 'special', title: 'Test', car: 'green',
    trackIds: [`official-event-${digest('one')}`, `official-event-${digest('two')}`, `official-event-${digest('three')}`] },
  tracks, createdAt: 0, ttl: -1 }
type Row = { id: string; userId: string; content: string; contentDigest: string }
const rows = new Map<string, Row>()
const create = vi.fn()
const validate = vi.fn<typeof prepareCupCourse>()
beforeEach(() => {
  rows.clear()
  vi.clearAllMocks()
  validate.mockImplementation(async (_content, id) => ({ valid: true, content: JSON.stringify({ id }) }))
  create.mockImplementation(async (row: Row) => {
    if (rows.has(row.id)) throw { code: 409 }
    rows.set(row.id, structuredClone(row))
  })
  vi.mocked(cosmosContainer).mockReturnValue({ items: { create }, item: (id: string, partition: string) => ({
    read: async () => {
      expect(partition).toBe('weekly-cup-courses-v1')
      const resource = rows.get(id)
      if (!resource) throw { code: 404 }
      return { resource }
    },
  }) } as unknown as ReturnType<typeof cosmosContainer>)
})

it('stores immutable verified courses, reuses identical content and never returns private draft metadata', async () => {
  await storeDraftCupCourses(config, draft, validate)
  await storeDraftCupCourses(config, draft, validate)
  expect(rows.size).toBe(3)
  const id = draft.definition.trackIds[0]
  if (!id) throw new Error('Missing round')
  const content = JSON.stringify({ id })
  expect(await readRemoteCupCourse(config, id)).toEqual({ trackId: id, content, contentDigest: digest(content) })
  validate.mockResolvedValueOnce({ valid: true, content: 'different' })
  await expect(storeDraftCupCourses(config, draft, validate)).rejects.toThrow('conflicts')
  expect(rows.get(id)?.content).toBe(content)
})

it('validates all three rounds before storing any course', async () => {
  validate.mockResolvedValueOnce({ valid: false, reason: 'Missing checkpoint' })
  await expect(storeDraftCupCourses(config, draft, validate)).rejects.toThrow('Missing checkpoint')
  expect(create).not.toHaveBeenCalled()
  await expect(storeDraftCupCourses(config, { ...draft, tracks: [{ ...{ content: 'one', revision: digest('one'), name: 'one' }, content: 'changed' }, ...tracks.slice(1)] }, validate)).rejects.toThrow('Invalid frozen draft course')
  expect(create).not.toHaveBeenCalled()
})

it('distinguishes absent courses from corrupt persisted content', async () => {
  const id = draft.definition.trackIds[0]
  if (!id) throw new Error('Missing round')
  await expect(readRemoteCupCourse(config, id)).resolves.toBeUndefined()
  await storeDraftCupCourses(config, draft, validate)
  const row = rows.get(id)
  if (!row) throw new Error('Missing stored round')
  rows.set(id, { ...row, content: 'tampered' })
  await expect(readRemoteCupCourse(config, id)).rejects.toThrow('Invalid stored Cup course')
})

it('handles an empty SDK 404 without accepting an empty successful response', async () => {
  const read = vi.fn().mockResolvedValueOnce({ statusCode: 404, resource: undefined })
    .mockResolvedValueOnce({ statusCode: 200, resource: undefined })
  vi.mocked(cosmosContainer).mockReturnValue({ item: () => ({ read }) } as unknown as ReturnType<typeof cosmosContainer>)
  const id = draft.definition.trackIds[0]
  await expect(readRemoteCupCourse(config, id)).resolves.toBeUndefined()
  await expect(readRemoteCupCourse(config, id)).rejects.toThrow('Invalid stored Cup course.')
})
